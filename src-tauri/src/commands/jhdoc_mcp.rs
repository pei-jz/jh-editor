//! The JH Doc MCP server that ships beside the exe (`jhdoc-mcp/`, put there by
//! `scripts/build-jhdoc-mcp.mjs` and `tauri.release.conf.json`, or by the
//! portable zip), and what the settings screen needs to register it with
//! Claude.
//!
//! The server runs on the user's own Node, started by Claude over stdio: the
//! editor never starts it and it opens no port. All this module does is say
//! where things are. Editing Claude Desktop's config is done by the frontend,
//! which keeps the file's key order (a serde_json Map would sort it).

use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{command, AppHandle, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JhDocMcpInfo {
    /// `server.mjs` to hand to `node`, or None when this build has none.
    server: Option<String>,
    /// `node --version` without the leading "v", or None when there is no node on PATH.
    node_version: Option<String>,
    /// True for Node 20 or later, which the bundle targets.
    node_ok: bool,
    /// Claude Desktop's `claude_desktop_config.json`, or None when Claude Desktop
    /// does not seem to be installed. The file itself may not exist yet.
    desktop_config: Option<String>,
}

/// `\\?\C:\...` from canonicalize reads badly in a config file and in a shell.
fn plain(p: PathBuf) -> String {
    let s = p.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s)
}

fn server_path(app: &AppHandle) -> Option<PathBuf> {
    // A dev build uses the source, so a change there is what Claude runs.
    #[cfg(debug_assertions)]
    {
        let p = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("packages")
            .join("jhdoc-mcp")
            .join("server.mjs");
        if p.is_file() {
            return p.canonicalize().ok();
        }
    }
    // Installed: the resource folder. Portable: beside the exe. On Windows the
    // two are the same folder, but the exe's own folder is asked too in case
    // a future layout moves resources.
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(d) = app.path().resource_dir() {
        dirs.push(d);
    }
    if let Some(d) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
        dirs.push(d);
    }
    dirs.into_iter()
        .map(|d| d.join("jhdoc-mcp").join("server.mjs"))
        .find(|p| p.is_file())
        .and_then(|p| p.canonicalize().ok())
}

fn node_version() -> Option<String> {
    let mut cmd = std::process::Command::new("node");
    cmd.arg("--version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Some(v.trim_start_matches('v').to_string()).filter(|v| !v.is_empty())
}

fn node_major_ok(version: &str) -> bool {
    version.split('.').next().and_then(|m| m.parse::<u32>().ok()).map_or(false, |m| m >= 20)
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

#[command(async)]
pub fn jhdoc_mcp_info(app: AppHandle) -> JhDocMcpInfo {
    let node = node_version();
    JhDocMcpInfo {
        server: server_path(&app).map(plain),
        node_ok: node.as_deref().map_or(false, node_major_ok),
        node_version: node,
        desktop_config: desktop_config().map(|p| p.to_string_lossy().to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_20_and_later_is_enough() {
        assert!(node_major_ok("20.0.0"));
        assert!(node_major_ok("22.14.0"));
        assert!(!node_major_ok("18.19.1"));
        assert!(!node_major_ok("garbage"));
    }

    #[test]
    fn the_long_path_prefix_is_dropped() {
        assert_eq!(plain(PathBuf::from(r"\\?\C:\a\server.mjs")), r"C:\a\server.mjs");
        assert_eq!(plain(PathBuf::from(r"C:\a\server.mjs")), r"C:\a\server.mjs");
    }
}
