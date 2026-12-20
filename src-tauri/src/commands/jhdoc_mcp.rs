//! The JH Doc MCP server that ships beside the exe (`jhdoc-mcp/jhdoc.exe`, put there by
//! `scripts/build-jhdoc-mcp.mjs` and `tauri.release.conf.json`, or by the
//! portable zip), and what the settings screen needs to show how to
//! register it with an AI app (Claude, Codex / ChatGPT).
//!
//! That app starts `jhdoc.exe mcp` over stdio and needs nothing else installed:
//! the editor never starts it and it opens no port. All this module does is say
//! where things are; nobody's config file is read or written.

use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{command, AppHandle, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JhDocMcpInfo {
    /// `jhdoc.exe`, or None when this build has none.
    exe: Option<String>,
    /// Claude Desktop's `claude_desktop_config.json`, or None when Claude Desktop
    /// does not seem to be installed. The file itself may not exist yet. Written
    /// with %APPDATA% and the like, for reading: it names the user otherwise.
    desktop_config: Option<String>,
}

/// `\\?\C:\...` from canonicalize reads badly in a config file and in a shell.
fn plain(p: PathBuf) -> String {
    let s = p.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s)
}

fn exe_path(app: &AppHandle) -> Option<PathBuf> {
    // Installed: the resource folder. Portable: beside the exe. On Windows the
    // two are the same folder, but the exe's own folder is asked too in case
    // a future layout moves resources.
    let mut dirs: Vec<PathBuf> = Vec::new();
    // A dev build shows the one that `npm run build:mcp` made.
    #[cfg(debug_assertions)]
    dirs.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("target"));
    if let Ok(d) = app.path().resource_dir() {
        dirs.push(d);
    }
    if let Some(d) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
        dirs.push(d);
    }
    dirs.into_iter()
        .map(|d| d.join("jhdoc-mcp").join("jhdoc.exe"))
        .find(|p| p.is_file())
        .and_then(|p| p.canonicalize().ok())
}

/// Where Claude Desktop keeps its config. The regular installer uses
/// %APPDATA%\Claude; the Microsoft Store build is redirected into its package
/// folder. A config file that exists wins; otherwise a Claude folder that
/// exists (Claude Desktop is installed but has no config yet).
fn desktop_config() -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(appdata) = std::env::var_os("APPDATA") {
        dirs.push(PathBuf::from(appdata).join("Claude"));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let packages = PathBuf::from(local).join("Packages");
        if let Ok(entries) = std::fs::read_dir(&packages) {
            for e in entries.flatten() {
                if e.file_name().to_string_lossy().starts_with("Claude_") {
                    dirs.push(e.path().join("LocalCache").join("Roaming").join("Claude"));
                }
            }
        }
    }
    let file = |d: &PathBuf| d.join("claude_desktop_config.json");
    dirs.iter().map(file).find(|f| f.is_file()).or_else(|| dirs.iter().find(|d| d.is_dir()).map(file))
}

/// The folder a variable stands for written as that variable: the same text on
/// every PC, without the user's name in it. Explorer and the Run box open it.
fn with_variables(path: &str, vars: &[(&str, Option<String>)]) -> String {
    for (name, value) in vars {
        let dir = value.as_deref().unwrap_or("").trim_end_matches('\\');
        let (Some(head), Some(rest)) = (path.get(..dir.len()), path.get(dir.len()..)) else {
            continue;
        };
        if !dir.is_empty() && head.eq_ignore_ascii_case(dir) && rest.starts_with('\\') {
            return format!("%{name}%{rest}");
        }
    }
    path.to_string()
}

#[command(async)]
pub fn jhdoc_mcp_info(app: AppHandle) -> JhDocMcpInfo {
    let vars = ["APPDATA", "LOCALAPPDATA", "USERPROFILE"].map(|v| (v, std::env::var(v).ok()));
    JhDocMcpInfo {
        exe: exe_path(&app).map(plain),
        desktop_config: desktop_config().map(|p| with_variables(&p.to_string_lossy(), &vars)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_config_path_is_written_with_variables() {
        let vars = [
            ("APPDATA", Some(r"C:\Users\利用者\AppData\Roaming".to_string())),
            ("LOCALAPPDATA", Some(r"C:\Users\利用者\AppData\Local\".to_string())),
            ("USERPROFILE", Some(r"C:\Users\利用者".to_string())),
        ];
        let short = |p: &str| with_variables(p, &vars);
        assert_eq!(short(r"C:\Users\利用者\AppData\Roaming\Claude\a.json"), r"%APPDATA%\Claude\a.json");
        // The Microsoft Store build
        assert_eq!(
            short(r"c:\users\利用者\appdata\local\Packages\Claude_x\a.json"),
            r"%LOCALAPPDATA%\Packages\Claude_x\a.json"
        );
        assert_eq!(short(r"C:\Users\利用者\x\a.json"), r"%USERPROFILE%\x\a.json");
        // Only a whole folder name, and only where there is something to replace
        assert_eq!(short(r"C:\Users\利用者\AppData\Roaming2\a.json"), r"%USERPROFILE%\AppData\Roaming2\a.json");
        assert_eq!(short(r"D:\a.json"), r"D:\a.json");
        assert_eq!(with_variables(r"C:\a.json", &[("APPDATA", None), ("X", Some(String::new()))]), r"C:\a.json");
    }

    #[test]
    fn the_long_path_prefix_is_dropped() {
        assert_eq!(plain(PathBuf::from(r"\\?\C:\a\jhdoc.exe")), r"C:\a\jhdoc.exe");
        assert_eq!(plain(PathBuf::from(r"C:\a\jhdoc.exe")), r"C:\a\jhdoc.exe");
    }
}
