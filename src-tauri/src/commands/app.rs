use tauri::command;

#[command]
pub fn get_launch_args() -> Vec<String> {
    std::env::args().collect()
}

/// True when `path` points at an existing directory. Used at startup to decide
/// whether a launch argument should open as a workspace (folder) or a file.
#[command(async)]
pub fn path_is_dir(path: String) -> bool {
    std::path::Path::new(&path).is_dir()
}

/// Expand shell-style environment placeholders in a path so the frontend can
/// pass platform-portable strings like "%APPDATA%/JH/ai-connection.json" or
/// "$HOME/.config/JH/ai-connection.json" and get back an absolute, resolved
/// filesystem path.
///
/// Used by ConnectionConfig.js to auto-discover the JH AI Agent connection
/// settings written by JH AI Agent's "Export Connection" button.
///
/// Supports:
///   - %NAME%   (Windows)
///   - $NAME    (Unix, simple form)
///   - ${NAME}  (Unix, braced form)
///
/// Unknown variables are left as-is; the caller (JS) treats unresolved
/// placeholders as "skip this candidate path".
#[command]
pub fn expand_env_path(path: String) -> String {
    let mut out = String::with_capacity(path.len() + 32);
    let bytes = path.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let c = bytes[i];
        // Windows: %NAME%
        if c == b'%' {
            if let Some(end) = bytes[i + 1..].iter().position(|&b| b == b'%') {
                let name = &path[i + 1..i + 1 + end];
                if let Ok(val) = std::env::var(name) {
                    out.push_str(&val);
                    i += end + 2;
                    continue;
                }
            }
        }
        // Unix: ${NAME}
        if c == b'$' && i + 1 < bytes.len() && bytes[i + 1] == b'{' {
            if let Some(end) = bytes[i + 2..].iter().position(|&b| b == b'}') {
                let name = &path[i + 2..i + 2 + end];
                if let Ok(val) = std::env::var(name) {
                    out.push_str(&val);
                    i += end + 3;
                    continue;
                }
            }
        }
        // Unix: $NAME (alphanumeric + underscore until non-name char)
        if c == b'$' && i + 1 < bytes.len()
            && (bytes[i + 1].is_ascii_alphabetic() || bytes[i + 1] == b'_') {
            let mut end = i + 1;
            while end < bytes.len()
                && (bytes[end].is_ascii_alphanumeric() || bytes[end] == b'_') {
                end += 1;
            }
            let name = &path[i + 1..end];
            if let Ok(val) = std::env::var(name) {
                out.push_str(&val);
                i = end;
                continue;
            }
        }
        // A whole character, not a byte: paths are often not ASCII. `i` is on a
        // boundary here because everything skipped above ends on an ASCII byte.
        let Some(ch) = path[i..].chars().next() else { break };
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Open the webview's developer tools.
///
/// The window has to ask for these itself. F12 is bound to Go to Definition in
/// the editor, and a matched shortcut calls preventDefault() — which also
/// swallows WebView2's own DevTools hotkey, so the only way in was gone.
/// Ctrl+Shift+I now routes here instead of relying on the runtime.
///
/// This stays available in release builds (the `devtools` feature on the tauri
/// crate). A shipped build fails differently from a dev one — the assets are
/// bundled and served from `tauri://`, and the configured CSP is only injected
/// there, so a whole class of problem first appears in the packaged app and
/// nowhere else. Without this the only report from such a build is whatever the
/// user can describe from a screenshot.
#[command]
pub fn open_devtools(webview: tauri::WebviewWindow) -> Result<(), String> {
    webview.open_devtools();
    Ok(())
}

/// Whether this build is the copy the installer put on disk.
///
/// The updater downloads an NSIS installer and runs it with `/UPDATE` and no
/// `/D`, so the new version always lands in the registered install directory.
/// Run a portable copy of the exe and accept an update and it "succeeds": the
/// installer writes a fresh install somewhere else, the exe still running is
/// untouched, and the next launch is the same old build. No error is raised,
/// so nothing tells the user their update went to another folder.
///
/// The installer records where it put things (src-tauri/nsis/hooks.nsh). If
/// that value is missing, or names a different directory than the one this exe
/// is sitting in, this is not the installed copy and the update path must stay
/// closed.
///
/// Anywhere but Windows this is meaningless — there is no portable build to
/// tell apart — so it answers yes and nothing gets disabled.
#[command(async)]
pub fn is_installed() -> bool {
    #[cfg(not(windows))]
    {
        true
    }

    #[cfg(windows)]
    {
        use std::path::Path;

        let Ok(exe) = std::env::current_exe() else {
            return false;
        };
        let Some(dir) = exe.parent() else {
            return false;
        };

        // Compare canonical paths: the recorded value and the running exe can
        // disagree over a trailing separator, 8.3 short names or case, and all
        // three would read as "not installed" on a plain string compare.
        let Ok(dir) = dir.canonicalize() else {
            return false;
        };

        const KEY: &str = r"Software\io.github.pei-jz.jheditor";

        // Which hive depends on the install mode the user picked, so try both.
        [
            windows_registry::CURRENT_USER,
            windows_registry::LOCAL_MACHINE,
        ]
        .iter()
        .filter_map(|hive| hive.open(KEY).ok())
        .filter_map(|key| key.get_string("InstallLocation").ok())
        .any(|recorded| {
            Path::new(&recorded)
                .canonicalize()
                .map(|p| p == dir)
                .unwrap_or(false)
        })
    }
}

/// Font families installed on this machine.
///
/// The picker offered three hardcoded names, which is no use to anyone who
/// installed the font they actually want to write in.
///
/// Windows registers every installed face under Fonts, keyed by display name:
/// `"Consolas (TrueType)" = "consola.ttf"`. That is enough for a picker, and it
/// costs one registry read — no font files are parsed and nothing is prompted
/// for. Per-user installs live in the same path under HKCU, so both are read.
///
/// The trailing `(TrueType)` and the style words are stripped so the list holds
/// families rather than every weight: "Arial", not "Arial Bold Italic". Whether
/// a family is monospaced is not recorded here at all — the caller measures
/// that in the webview, where it can just render two glyphs and compare.
#[command(async)]
pub fn list_fonts() -> Vec<String> {
    #[cfg(not(windows))]
    {
        Vec::new()
    }

    #[cfg(windows)]
    {
        use std::collections::BTreeSet;

        const KEY: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts";

        // Weight and style words that turn a family into one of its faces.
        const FACES: [&str; 14] = [
            "Thin", "Extralight", "Ultralight", "Light", "Semilight", "Regular",
            "Medium", "Semibold", "Demibold", "Bold", "Extrabold", "Heavy",
            "Black", "Italic",
        ];

        let mut families: BTreeSet<String> = BTreeSet::new();

        for hive in [
            windows_registry::CURRENT_USER,
            windows_registry::LOCAL_MACHINE,
        ] {
            let Ok(key) = hive.open(KEY) else { continue };
            let Ok(values) = key.values() else { continue };

            for (name, _) in values {
                // "Consolas (TrueType)" -> "Consolas"
                let mut label = match name.split_once(" (") {
                    Some((head, _)) => head.to_string(),
                    None => name.clone(),
                };

                // A single registration can list several names.
                if let Some((first, _)) = label.split_once('&') {
                    label = first.to_string();
                }

                // Drop trailing style words: "Arial Bold Italic" -> "Arial".
                loop {
                    let trimmed = label.trim().to_string();
                    let Some((head, tail)) = trimmed.rsplit_once(' ') else { break };
                    if FACES.iter().any(|f| f.eq_ignore_ascii_case(tail)) {
                        label = head.to_string();
                    } else {
                        label = trimmed;
                        break;
                    }
                }

                let label = label.trim();
                if !label.is_empty() {
                    families.insert(label.to_string());
                }
            }
        }

        families.into_iter().collect()
    }
}

/// Open the folder a file is in with the file selected, through the Shell itself.
/// An Explorer window already on that folder is reused. False when the Shell
/// would not do it; the caller falls back to explorer.exe.
#[cfg(target_os = "windows")]
fn select_in_explorer(native: &str) -> bool {
    use windows::core::HSTRING;
    use windows::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, IBindCtx, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{ILFree, SHOpenFolderAndSelectItems, SHParseDisplayName};

    let native = HSTRING::from(native);
    // A thread of its own: the call needs COM in a single-threaded apartment,
    // and the command pool's threads may already be in the other kind.
    std::thread::spawn(move || {
        // SAFETY: COM stays initialised on this thread for the whole block, and
        // the item list SHParseDisplayName allocates is freed exactly once.
        unsafe {
            let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let mut item = std::ptr::null_mut();
            let shown = SHParseDisplayName(&native, None::<&IBindCtx>, &mut item, 0, None).is_ok()
                && !item.is_null()
                // With no child items given, the item itself is selected in its parent.
                && SHOpenFolderAndSelectItems(item, None, 0).is_ok();
            if !item.is_null() {
                ILFree(Some(item));
            }
            if init.is_ok() {
                CoUninitialize();
            }
            shown
        }
    })
    .join()
    .unwrap_or(false)
}

/// explorer.exe's command line for a path, quoted by hand. Only the PATH may be
/// in quotes: `Command::arg` puts them around the whole of `/select,C:\a b.txt`
/// when there is a space in it, which Explorer does not understand — it opened
/// the Documents folder instead. A Windows file name cannot contain a quote.
#[cfg(target_os = "windows")]
fn explorer_argument(native: &str, is_dir: bool) -> String {
    if is_dir {
        format!("\"{native}\"")
    } else {
        format!("/select,\"{native}\"")
    }
}

#[cfg(all(test, target_os = "windows"))]
mod explorer_argument_tests {
    use super::explorer_argument;

    #[test]
    fn quotes_the_path_and_not_the_switch() {
        assert_eq!(
            explorer_argument("C:\\my docs\\a, b.txt", false),
            "/select,\"C:\\my docs\\a, b.txt\""
        );
        assert_eq!(explorer_argument("C:\\my docs", true), "\"C:\\my docs\"");
    }
}

/// Reveal a path in the OS file manager (Explorer / Finder / the desktop's
/// default). For a file the item itself is selected; for a directory the folder
/// is opened.
///
/// No shell is involved, so names containing spaces or `&` are safe.
#[command(async)]
pub fn reveal_in_file_manager(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    if !p.exists() {
        return Err(format!("Path not found: {}", path));
    }
    let is_dir = p.is_dir();

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // Explorer wants backslashes.
        let native = path.replace('/', "\\");
        if !is_dir && select_in_explorer(&native) {
            return Ok(());
        }
        let mut cmd = std::process::Command::new("explorer");
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd.raw_arg(explorer_argument(&native, is_dir));
        // explorer.exe returns a non-zero exit code even on success, so only a
        // spawn failure counts as an error here.
        cmd.spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        if is_dir { cmd.arg(&path); } else { cmd.arg("-R").arg(&path); }
        cmd.spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        // No portable "select the file" on Linux — open the containing folder.
        let target = if is_dir { p } else { p.parent().unwrap_or(p) };
        std::process::Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// What the explorer may hand to the OS. The same list as `OPENABLE` in
/// src/modules/utils/ExternalFiles.js.
const OPENABLE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "bmp", "ico", "webp",
    "zip", "tar", "gz", "7z", "rar",
    "doc", "ppt",
    "mp3", "mp4", "wav", "avi", "mov", "mkv",
    "db", "sqlite",
];

/// Documents the editor shows itself but that the user may still ask to open
/// with the OS's application by name. No scripts (their default action runs
/// them) and no macro-enabled Office formats. The same list as `DOCUMENTS` in
/// src/modules/utils/ExternalFiles.js.
const DOCUMENT_EXTENSIONS: &[&str] = &[
    "txt", "md", "markdown", "csv", "tsv", "log",
    "json", "xml", "yaml", "yml", "html", "htm", "svg", "rtf",
    "xlsx", "xls", "docx", "pptx", "ods", "odt", "odp",
    "pdf",
];

/// An allowlist, not a list of what is dangerous: such a list is never complete
/// (.scr, .hta, .cpl, .lnk …), and an unlisted name must fail closed. A trailing
/// dot or space, which Windows strips when it opens the file, leaves an extension
/// that matches nothing. A colon past the drive names an alternate data stream.
fn is_openable_path(path: &str) -> bool {
    let p = std::path::Path::new(path);
    let Some(name) = p.file_name().and_then(|n| n.to_str()) else { return false };
    if name.contains(':') {
        return false;
    }
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            let e = e.to_lowercase();
            OPENABLE_EXTENSIONS.contains(&e.as_str()) || DOCUMENT_EXTENSIONS.contains(&e.as_str())
        })
        .unwrap_or(false)
}

/// Open a file from the explorer with the application the OS has for it.
///
/// Opening with the default handler is a shell execute, which for an `.exe` means
/// running it, so this refuses anything off the list above whatever the caller
/// asks for.
#[command(async)]
pub fn open_with_default_app(path: String) -> Result<(), String> {
    if !is_openable_path(&path) {
        return Err(format!("Not a file this opens: {}", path));
    }
    if !std::path::Path::new(&path).is_file() {
        return Err(format!("File not found: {}", path));
    }

    // Not `open::that_detached` on Windows: that goes through `cmd /c start`,
    // which expands %NAME% inside the file name, so a file called `%USERNAME%.png`
    // would be looked for under another name. explorer.exe takes the path as it
    // is. Quoted by hand
    // because it reads a bare comma as a switch separator; a Windows file name
    // cannot contain the quote itself.
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let native = path.replace('/', "\\");
        let mut cmd = std::process::Command::new("explorer");
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd.raw_arg(format!("\"{}\"", native));
        // As in reveal_in_file_manager: its exit code means nothing.
        cmd.spawn().map_err(|e| e.to_string())?;
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        open::that_detached(&path).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod open_with_default_app_tests {
    use super::*;

    #[test]
    fn takes_viewer_formats_in_any_case() {
        assert!(is_openable_path("C:/work/photo.png"));
        assert!(is_openable_path(r"C:\work\Report.PDF"));
        assert!(is_openable_path("C:/work/a,b & %PATH%.mp4"));
    }

    #[test]
    fn takes_documents_asked_for_by_name() {
        assert!(is_openable_path("C:/work/book.xlsx"));
        assert!(is_openable_path("C:/work/README.md"));
        assert!(is_openable_path("C:/work/page.HTML"));
        assert!(!is_openable_path("C:/work/book.xlsm"));
        assert!(!is_openable_path("C:/work/run.js"));
        assert!(!is_openable_path("C:/work/run.vbs"));
        assert!(!is_openable_path("C:/work/keys.reg"));
    }

    #[test]
    fn refuses_what_would_run() {
        for p in [
            "C:/work/setup.exe",
            "C:/work/report.pdf.exe",
            "C:/work/tool.jar",
            "C:/work/run.bat",
            "C:/work/run.cmd",
            "C:/work/run.ps1",
            "C:/work/saver.scr",
            "C:/work/link.lnk",
            "C:/work/page.hta",
            "C:/work/mod.pyc",
        ] {
            assert!(!is_openable_path(p), "{p}");
        }
    }

    #[test]
    fn refuses_names_windows_would_rewrite() {
        assert!(!is_openable_path("C:/work/setup.exe."));
        assert!(!is_openable_path("C:/work/setup.exe "));
        assert!(!is_openable_path("C:/work/setup.exe:hidden.png"));
    }

    #[test]
    fn refuses_names_without_an_extension() {
        assert!(!is_openable_path("C:/work/png"));
        assert!(!is_openable_path("C:/work/.png"));
        assert!(!is_openable_path(""));
    }

    #[test]
    fn refuses_a_missing_file() {
        let err = open_with_default_app("C:/definitely/not/here.png".into()).unwrap_err();
        assert!(err.contains("not found"), "{err}");
    }

    #[test]
    fn refuses_a_folder_named_like_a_file() {
        let dir = std::env::temp_dir().join("jh_open_default_dir.png");
        std::fs::create_dir_all(&dir).unwrap();
        let err = open_with_default_app(dir.to_string_lossy().into_owned()).unwrap_err();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(err.contains("not found"), "{err}");
    }
}

// ── J.H AI Agent — launch / install detection / download page ───────────────
//
// The editor talks to a SEPARATE desktop app (J.H AI Agent). The frontend used
// to probe it at startup; now the probe happens on first AI use, and when the
// agent is not there the frontend offers to start it — or, when it is not
// installed, to open its download page. These commands are the backend half of
// that: finding and launching an installed agent, and opening a URL in the
// default browser.

const JH_AGENT_REG_KEY: &str = r"Software\io.github.pei-jz.jhaiagent";

/// Absolute path of the installed J.H AI Agent executable, if any.
///
/// The agent's NSIS hook records its install directory under the same key
/// `is_installed()` reads for THIS app (jh-ai-agent/src-tauri/nsis/hooks.nsh),
/// so this is the canonical way to find it. The binary name follows its
/// `mainBinaryName` ("J.H AI Agent").
#[cfg(windows)]
fn jh_agent_exe_path() -> Option<String> {
    use std::path::Path;

    for hive in [
        windows_registry::CURRENT_USER,
        windows_registry::LOCAL_MACHINE,
    ] {
        let Ok(key) = hive.open(JH_AGENT_REG_KEY) else { continue };
        let Ok(dir) = key.get_string("InstallLocation") else { continue };

        let named = Path::new(&dir).join("J.H AI Agent.exe");
        if named.exists() {
            return Some(named.to_string_lossy().to_string());
        }
        // Fallback: any exe in the recorded install dir. The product name is
        // stable, but this costs nothing and covers a future rename.
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|s| s.to_str()) == Some("exe") {
                    return Some(p.to_string_lossy().to_string());
                }
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn jh_agent_exe_path() -> Option<String> {
    let app = "/Applications/J.H AI Agent.app";
    std::path::Path::new(app)
        .exists()
        .then(|| app.to_string())
}

#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
fn jh_agent_exe_path() -> Option<String> {
    None
}

/// Whether J.H AI Agent is installed (its install location resolves).
#[command(async)]
pub fn is_jh_agent_installed() -> bool {
    jh_agent_exe_path()
        .map(|p| std::path::Path::new(&p).exists())
        .unwrap_or(false)
}

/// Start J.H AI Agent. Fails when it is not installed (the frontend then
/// points the user at the download page instead).
#[command(async)]
pub fn launch_jh_agent() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let exe = jh_agent_exe_path()
            .ok_or_else(|| "J.H AI Agent is not installed.".to_string())?;
        std::process::Command::new(&exe)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        if jh_agent_exe_path().is_none() {
            return Err("J.H AI Agent is not installed.".to_string());
        }
        std::process::Command::new("open")
            .arg("-a")
            .arg("J.H AI Agent")
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Err("Launching J.H AI Agent is not supported on this platform.".to_string())
    }
}

/// Open a URL in the default browser (the agent's download page).
#[command(async)]
pub fn open_url(url: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // explorer.exe hands http(s) URLs to the default browser. Passing the
        // URL as an ARGUMENT avoids any shell interpolation (same reasoning as
        // reveal_in_file_manager above).
        let mut cmd = std::process::Command::new("explorer");
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd.arg(&url);
        cmd.spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::expand_env_path;

    #[test]
    fn keeps_non_ascii_paths_intact() {
        let path = r"C:\案件\A社\設計書";
        assert_eq!(expand_env_path(path.to_string()), path);
    }

    #[test]
    fn expands_a_variable_next_to_non_ascii_text() {
        std::env::set_var("JH_EXPAND_TEST", r"D:\データ");
        assert_eq!(expand_env_path(r"%JH_EXPAND_TEST%\案件".to_string()), r"D:\データ\案件");
    }
}
