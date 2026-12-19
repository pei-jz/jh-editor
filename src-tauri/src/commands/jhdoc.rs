//! PDF export of a JH Doc.
//!
//! The document is drawn to one HTML file by the frontend, with its own print
//! CSS (A4 pages, or one 16:9 page per slide). Turning that into a PDF is the
//! browser's job: Edge ships with Windows, and started headless it prints the
//! page to a file without a window, a dialog or a printer.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::command;

/// A long document with many figures takes a few seconds. Past this the browser
/// is stuck (a policy prompt, a damaged install) and is stopped.
const TIMEOUT: Duration = Duration::from_secs(90);

/// How long to wait for the file after the browser has left without an error.
const LATE: Duration = Duration::from_secs(30);

/// Only pages written by JH Doc are handed to the browser: this is not a way to
/// run any HTML.
fn is_jhdoc_html(html: &str) -> bool {
    html.contains("<meta name=\"generator\" content=\"jhdoc-render ")
}

fn is_pdf(path: &Path) -> bool {
    path.extension()
        .map(|e| e.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false)
}

/// Edge first (always there on Windows), then Chrome.
fn find_browser() -> Option<PathBuf> {
    let mut list: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    for rel in [
        "Microsoft\\Edge\\Application\\msedge.exe",
        "Google\\Chrome\\Application\\chrome.exe",
    ] {
        for var in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
            if let Some(base) = std::env::var_os(var) {
                list.push(Path::new(&base).join(rel));
            }
        }
    }
    #[cfg(target_os = "macos")]
    for p in [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ] {
        list.push(p.into());
    }
    #[cfg(target_os = "linux")]
    for p in [
        "/usr/bin/google-chrome",
        "/usr/bin/microsoft-edge",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
    ] {
        list.push(p.into());
    }
    list.into_iter().find(|p| p.is_file())
}

/// Print a drawn JH Doc to `out`. `slides` prints one slide per page in its
/// final state. The PDF is written beside the temporary page first, so a failed
/// run never leaves a half-written file where the old one was.
#[command(async)]
pub fn export_jhdoc_pdf(html: String, out: String, slides: bool) -> Result<(), String> {
    let out = PathBuf::from(out);
    if !is_jhdoc_html(&html) {
        return Err("Not a JH Doc page".into());
    }
    if !is_pdf(&out) {
        return Err(format!("Not a PDF file name: {}", out.display()));
    }
    let browser = find_browser().ok_or("Microsoft Edge or Google Chrome is needed to write a PDF")?;

    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("jhdoc-pdf-{}-{}", std::process::id(), nanos));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let result = print(&browser, &dir, &html, &out, slides, TIMEOUT);
    remove_when_free(dir);
    result
}

fn print(
    browser: &Path,
    dir: &Path,
    html: &str,
    out: &Path,
    slides: bool,
    timeout: Duration,
) -> Result<(), String> {
    let page = dir.join("page.html");
    let pdf = dir.join("page.pdf");
    std::fs::write(&page, html).map_err(|e| e.to_string())?;
    let mut url = tauri::Url::from_file_path(&page).map_err(|_| "Bad temporary path".to_string())?;
    if slides {
        url.set_query(Some("print"));
    }

    let mut cmd = Command::new(browser);
    cmd.args([
        "--headless=new",
        "--disable-gpu",
        "--disable-extensions",
        "--no-first-run",
        "--no-default-browser-check",
        "--no-pdf-header-footer",
        // Figures and charts are drawn by the page after it loads.
        "--virtual-time-budget=8000",
    ])
    // A profile of its own: a running Edge would otherwise take the request
    // over and never print.
    .arg(format!("--user-data-dir={}", dir.join("profile").display()))
    .arg(format!("--print-to-pdf={}", pdf.display()))
    .arg(url.as_str())
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let started = Instant::now();
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if started.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("The browser did not finish writing the PDF".into());
            }
            None => std::thread::sleep(Duration::from_millis(60)),
        }
    };
    // Edge 159 and later hands the work to another process and leaves at once, so
    // a clean exit does not mean the file is there yet.
    let late = if status.success() { timeout.min(LATE) } else { Duration::ZERO };
    let mut bytes = read_finished(&pdf, late).ok_or("The browser did not write the PDF")?;
    relativize_links(&mut bytes, &url);
    std::fs::write(out, bytes).map_err(|e| format!("{}: {}", out.display(), e))
}

/// The PDF, once it is all there: it ends with its end mark, or has stopped
/// growing. `None` if it does not come within `wait` or is something else.
fn read_finished(pdf: &Path, wait: Duration) -> Option<Vec<u8>> {
    let started = Instant::now();
    let mut seen = (0, Instant::now());
    loop {
        let bytes = std::fs::read(pdf).unwrap_or_default();
        if bytes.len() >= 5 && !bytes.starts_with(b"%PDF-") {
            return None;
        }
        if bytes.trim_ascii_end().ends_with(b"%%EOF") {
            return Some(bytes);
        }
        if bytes.len() != seen.0 {
            seen = (bytes.len(), Instant::now());
        } else if !bytes.is_empty() && seen.1.elapsed() > Duration::from_secs(1) {
            return Some(bytes);
        }
        if bytes.is_empty() && started.elapsed() >= wait {
            return None;
        }
        std::thread::sleep(Duration::from_millis(60));
    }
}

/// The folder holds the whole document, so it must not stay behind. The browser
/// may keep its profile open for a moment after the PDF is written.
fn remove_when_free(dir: PathBuf) {
    if std::fs::remove_dir_all(&dir).is_ok() {
        return;
    }
    std::thread::spawn(move || {
        for _ in 0..40 {
            std::thread::sleep(Duration::from_millis(500));
            if std::fs::remove_dir_all(&dir).is_ok() || !dir.exists() {
                return;
            }
        }
    });
}

/// The browser writes a relative link (to another document, `02-spec.html`) as
/// the absolute `file:///C:/Users/<name>/AppData/...` of the temporary page. That
/// opens nothing for whoever gets the PDF, and shows them the user's folder.
/// Put the relative link back. Links are stored uncompressed, and a PDF finds its
/// objects by byte offset, so what a link loses is filled with spaces.
/// The same for the command line and the MCP server: packages/jhdoc/src/pdf-links.js
fn relativize_links(pdf: &mut [u8], page: &tauri::Url) {
    const KEY: &[u8] = b"/URI";
    let mut i = 0;
    while i + KEY.len() < pdf.len() {
        if !pdf[i..].starts_with(KEY) {
            i += 1;
            continue;
        }
        i += KEY.len();
        let mut start = i;
        while pdf.get(start).map_or(false, |b| b.is_ascii_whitespace()) {
            start += 1;
        }
        if pdf.get(start) != Some(&b'(') {
            continue;
        }
        start += 1;
        if !pdf[start..].starts_with(b"file:") {
            continue;
        }
        // The string ends at the first bracket that is not escaped
        let mut raw = Vec::new();
        let mut end = start;
        while end < pdf.len() && pdf[end] != b')' {
            if pdf[end] == b'\\' {
                end += 1;
            }
            if let Some(b) = pdf.get(end) {
                raw.push(*b);
            }
            end += 1;
        }
        if end >= pdf.len() {
            return;
        }
        let url = String::from_utf8_lossy(&raw).into_owned();
        let name = url.rsplit('/').next().unwrap_or("").to_string();
        let mut link = escape_pdf(&relative_link(&url, page).unwrap_or_else(|| name.clone()));
        if link.len() > end - start {
            link = escape_pdf(&name);
        }
        let close = start + link.len();
        pdf[start..close].copy_from_slice(&link);
        pdf[close] = b')';
        pdf[close + 1..=end].fill(b' ');
        i = end;
    }
}

/// `None` when there is no relative form (another drive).
fn relative_link(url: &str, page: &tauri::Url) -> Option<String> {
    let url = tauri::Url::parse(url).ok()?;
    if url.path() == page.path() {
        return Some(format!("#{}", url.fragment().unwrap_or("")));
    }
    page.make_relative(&url).filter(|r| !r.contains(':'))
}

fn escape_pdf(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len());
    for b in s.bytes() {
        if matches!(b, b'\\' | b'(' | b')') {
            out.push(b'\\');
        }
        out.push(b);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = "<!DOCTYPE html><html><head><meta name=\"generator\" content=\"jhdoc-render 0.1.0\"><style>@page{size:A4}</style></head><body>x</body></html>";

    #[test]
    fn only_jhdoc_pages_and_pdf_names() {
        assert!(export_jhdoc_pdf("<html></html>".into(), "C:/x/a.pdf".into(), false).is_err());
        assert!(export_jhdoc_pdf(PAGE.into(), "C:/x/a.exe".into(), false).is_err());
        // Another tool's page, and one that only talks about JH Doc
        for page in [
            "<meta name=\"generator\" content=\"other 1.0\">",
            "<p>content=\"jhdoc-render 0.1.0\"</p>",
        ] {
            let e = export_jhdoc_pdf(page.into(), "C:/x/a.pdf".into(), false).unwrap_err();
            assert_eq!(e, "Not a JH Doc page");
        }
    }

    /// Run `print` with a batch file standing in for the browser, over a PDF
    /// that is already there. Returns the result, what `out` holds afterwards
    /// and how long it took.
    #[cfg(windows)]
    fn with_browser(name: &str, script: &str, timeout: Duration) -> (Result<(), String>, Vec<u8>, Duration) {
        let dir = std::env::temp_dir().join(format!("jhdoc-fake-{}-{}", name, std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let browser = dir.join("browser.cmd");
        std::fs::write(&browser, format!("@echo off\r\n{script}\r\n")).unwrap();
        let out = dir.join("old.pdf");
        std::fs::write(&out, b"%PDF-old").unwrap();
        let started = Instant::now();
        let result = print(&browser, &dir, PAGE, &out, false, timeout);
        let took = started.elapsed();
        let left = std::fs::read(&out).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        (result, left, took)
    }

    #[cfg(windows)]
    #[test]
    fn a_fake_browser_that_works_replaces_the_old_pdf() {
        // Shows the stand-in is really run, so the failures below mean something
        let (r, left, _) = with_browser("ok", ">\"%~dp0page.pdf\" echo %%PDF-new", Duration::from_secs(20));
        assert_eq!(r, Ok(()));
        assert!(left.starts_with(b"%PDF-new"));
    }

    #[cfg(windows)]
    #[test]
    fn a_browser_that_leaves_before_the_pdf_is_written_is_waited_for() {
        // What Edge 159 does: the process that was started ends, another one writes
        let late = "start \"\" /b cmd /c \"ping -n 3 127.0.0.1 >nul & >\"%~dp0page.pdf\" echo %%PDF-late\"";
        let (r, left, _) = with_browser("late", late, Duration::from_secs(20));
        assert_eq!(r, Ok(()));
        assert!(left.starts_with(b"%PDF-late"));
    }

    #[cfg(windows)]
    #[test]
    fn output_that_is_not_a_pdf_is_refused_and_the_old_file_stays() {
        let (r, left, _) = with_browser("junk", ">\"%~dp0page.pdf\" echo an error page", Duration::from_secs(20));
        assert_eq!(r.unwrap_err(), "The browser did not write the PDF");
        assert_eq!(left, b"%PDF-old");
    }

    #[cfg(windows)]
    #[test]
    fn a_browser_that_writes_nothing_is_an_error_and_the_old_file_stays() {
        let (r, left, _) = with_browser("none", "exit /b 3", Duration::from_secs(20));
        assert_eq!(r.unwrap_err(), "The browser did not write the PDF");
        assert_eq!(left, b"%PDF-old");
    }

    #[cfg(windows)]
    #[test]
    fn a_stuck_browser_is_stopped_and_the_old_file_stays() {
        let (r, left, took) = with_browser("stuck", ":again\r\ngoto again", Duration::from_millis(400));
        assert_eq!(r.unwrap_err(), "The browser did not finish writing the PDF");
        assert_eq!(left, b"%PDF-old");
        assert!(took < Duration::from_secs(10), "{took:?}");
    }

    #[test]
    fn a_browser_that_cannot_start_is_an_error() {
        let dir = std::env::temp_dir().join(format!("jhdoc-nobrowser-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let r = print(&dir.join("missing.exe"), &dir, PAGE, &dir.join("a.pdf"), false, TIMEOUT);
        assert!(r.is_err());
        assert!(!dir.join("a.pdf").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn links_lose_the_folder_and_the_file_keeps_its_length() {
        let page = tauri::Url::parse("file:///C:/Users/me/Temp/jhdoc-1/page.html?print").unwrap();
        let link = |url: &str| {
            let mut pdf = format!("%PDF- <</S /URI\n/URI ({url})>> end").into_bytes();
            let len = pdf.len();
            relativize_links(&mut pdf, &page);
            assert_eq!(pdf.len(), len);
            let s = String::from_utf8(pdf).unwrap();
            assert!(s.ends_with(">> end"));
            let from = s.find('(').unwrap() + 1;
            s[from..s.rfind(')').unwrap()].to_string()
        };
        assert_eq!(link("file:///C:/Users/me/Temp/jhdoc-1/02-spec.html#a"), "02-spec.html#a");
        assert_eq!(link("file:///C:/Users/me/Temp/other/x.html"), "../other/x.html");
        assert_eq!(link("file:///C:/Users/me/Temp/jhdoc-1/a\\(1\\).html"), "a\\(1\\).html");
        assert_eq!(link("file:///C:/Users/me/Temp/jhdoc-1/page.html?print#gone"), "#gone");
        assert_eq!(link("file:///D:/secret/x.html"), "x.html");
        assert_eq!(link("https://example.com/a"), "https://example.com/a");
    }

    #[test]
    fn writes_a_pdf() {
        if find_browser().is_none() {
            eprintln!("SKIPPED writes_a_pdf: no Edge or Chrome on this machine");
            return;
        }
        let dir = std::env::temp_dir().join(format!("jhdoc-pdf-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let out = dir.join("資料 1.pdf");
        let html = PAGE.replace("<body>x", "<body>x <a href=\"02-spec.html\">next</a>");
        export_jhdoc_pdf(html, out.to_string_lossy().into_owned(), false).unwrap();
        let pdf = std::fs::read(&out).unwrap();
        assert!(pdf.starts_with(b"%PDF-"));
        // The link is there, without the folder it was printed from
        let text = String::from_utf8_lossy(&pdf);
        assert!(text.contains("(02-spec.html)"), "no relative link");
        assert!(!text.contains("file:"), "a local path is left in the PDF");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
