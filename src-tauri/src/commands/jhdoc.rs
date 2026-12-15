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
    let _ = std::fs::remove_dir_all(&dir);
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
    loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(_) => break,
            None if started.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("The browser did not finish writing the PDF".into());
            }
            None => std::thread::sleep(Duration::from_millis(60)),
        }
    }
    let bytes = std::fs::read(&pdf).map_err(|_| "The browser did not write the PDF".to_string())?;
    if !bytes.starts_with(b"%PDF-") {
        return Err("The browser did not write the PDF".into());
    }
    std::fs::write(out, bytes).map_err(|e| format!("{}: {}", out.display(), e))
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
    fn writes_a_pdf() {
        if find_browser().is_none() {
            eprintln!("SKIPPED writes_a_pdf: no Edge or Chrome on this machine");
            return;
        }
        let dir = std::env::temp_dir().join(format!("jhdoc-pdf-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let out = dir.join("資料 1.pdf");
        export_jhdoc_pdf(PAGE.into(), out.to_string_lossy().into_owned(), false).unwrap();
        assert!(std::fs::read(&out).unwrap().starts_with(b"%PDF-"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
