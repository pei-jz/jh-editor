mod models;
mod commands;
pub mod askpass;

use tauri::Manager;
use crate::commands::lsp::{LspState, start_lsp, stop_lsp, lsp_did_open, lsp_did_change, lsp_did_close, lsp_request};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Single process for the whole app. A second launch is forwarded here and
        // routed to the right window in-process (focus the workspace that owns the
        // file, else open a new window).
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let target = args
                .iter()
                .skip(1)
                .find(|a| !a.starts_with("--"))
                .cloned()
                .unwrap_or_default();
            commands::window::route_second_launch(app, &target);
        }))
        // Holds no hotkey until Folder Jump is turned on (commands/folder_jump.rs).
        .plugin(tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _shortcut, event| {
                if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                    commands::folder_jump::on_hotkey(app);
                }
            })
            .build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build())
        // A plain `#[command] fn` runs on the MAIN thread — the one that pumps
        // the window's messages. A directory listing on a slow share, a file
        // held by antivirus or an OneDrive placeholder then stalls the whole
        // window: Windows greys it out as "not responding" and even the close
        // button stops working. Anything that touches the disk, spawns a
        // process or parses a file is declared `#[command(async)]` so it runs
        // on the runtime's pool instead. tests/MainThreadCommands.test.js
        // keeps it that way.
        .invoke_handler(tauri::generate_handler![
            commands::fs::read_dir,
            commands::fs::read_dir_details,
            commands::fs::read_file,
            commands::fs::write_file,
            commands::fs::write_file_bytes,
            commands::fs::diff_directories,
            commands::fs::parse_excel_to_markdown,
            commands::office::read_office_preview,
            commands::office::open_office_file,
            commands::deck::open_deck_in_browser,
            commands::deck::open_deck_audience,
            commands::office::read_office_image,
            commands::pdf::read_pdf_bytes,
            commands::jhdoc::export_jhdoc_pdf,
            commands::search::search_files,
            commands::search::list_all_files,
            commands::search::start_grep,
            commands::search::cancel_grep,
            commands::fs::create_dir,
            commands::fs::remove_file,
            commands::fs::rename_file,
            commands::fs::copy_file_cmd,
            commands::fs::copy_path,
            commands::fs::move_path,
            commands::fs::trash_paths,
            commands::fs::clipboard_set_files,
            commands::fs::clipboard_sequence,
            commands::fs::exists,
            commands::fs::read_file_auto_detect,
            commands::fs::read_file_with_encoding,
            commands::fs::paste_files,
            commands::fs::list_recursive,
            commands::app::get_launch_args,
            commands::app::path_is_dir,
            commands::app::reveal_in_file_manager,
            commands::file_drag::start_file_drag,
            commands::app::open_with_default_app,
            commands::window::create_app_window,
            commands::window::take_launch_path,
            commands::window::list_open_workspaces,
            commands::folder_jump::folder_jump_get_status,
            commands::folder_jump::folder_jump_set_config,
            commands::folder_jump::folder_jump_set_tray_labels,
            commands::folder_jump::folder_jump_hold_open,
            commands::folder_jump::open_folder_as_workspace,
            commands::folder_jump::open_folder_in_explorer,
            commands::folder_jump::open_terminal_at,
            commands::folder_jump::list_subfolders,
            commands::git::git_exec,
            commands::git::git_conflict_versions,
            commands::git::git_askpass_reply,
            commands::app::expand_env_path,
            commands::parser::parse_structured_data,
            commands::parser::get_node_children,
            commands::pty::spawn_pty,
            commands::pty::list_shells,
            commands::pty::stop_pty,
            commands::pty::write_to_pty,
            commands::pty::resize_pty,
            commands::fs::set_workspace_root,
            start_lsp,
            stop_lsp,
            lsp_did_open,
            lsp_did_change,
            lsp_did_close,
            lsp_request,
            commands::git::git_status,
            commands::git::git_diff,
            commands::git::git_add,
            commands::git::git_commit,
            commands::git::git_unstage,
            commands::git::git_log,
            commands::app::open_devtools,
            commands::app::is_installed,
            commands::app::list_fonts,
            commands::app::is_jh_agent_installed,
            commands::app::launch_jh_agent,
            commands::app::open_url,
            commands::fs::file_stats,
            commands::fs::list_notes,
            commands::git::git_push,
            commands::git::git_upstream,
            commands::git::git_remote_url,
            commands::git::git_default_branch,
            commands::git::gh_available,
            commands::git::gh_pr_create,
            commands::git::git_pull,
            commands::git::git_fetch,
            commands::git::git_show,
            commands::git::git_commit_files,
            commands::git::git_diff_files,
            commands::git::git_file_diff,
            commands::git::git_discard,
            commands::git::git_ignore,
            commands::git::find_git_repos,
            commands::git::git_init,
            commands::large_file::large_file_open,
            commands::large_file::large_file_lines,
            commands::large_file::large_file_search,
            commands::large_file::large_file_close,
            commands::large_file::editable_open,
            commands::large_file::editable_window,
            commands::large_file::editable_replace,
            commands::large_file::editable_line_count,
            commands::large_file::editable_search,
            commands::large_file::editable_save,
            commands::large_file::editable_close,
        ])
        // Git's credential questions come to the editor's dialog (askpass.rs).
        .setup(|app| {
            askpass::start(app.handle().clone());
            commands::folder_jump::setup(app.handle());
            Ok(())
        })
        .manage(commands::pty::PtyState::default())
        .manage(commands::fs::WorkspaceState::default())
        .manage(LspState::default())
        .manage(commands::large_file::LargeFileState::default())
        .manage(commands::large_file::EditableState::default())
        .manage(commands::window::PendingLaunch::default())
        // Every webview (the main window and any opened later) learns the real
        // paths of files dropped onto it. Idempotent across reloads.
        .on_page_load(|webview, _payload| commands::file_drop::install(webview))
        .on_window_event(|window, event| {
            if commands::folder_jump::handle_window_event(window, event) {
                return;
            }
            // Tear down a window's terminal and workspace entry when it closes,
            // so its shell process doesn't linger for the life of the app.
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                let label = window.label().to_string();
                let app = window.app_handle();
                if let Some(pty) = app.try_state::<commands::pty::PtyState>() {
                    commands::pty::stop_pty_for_label(&pty, &label);
                }
                if let Some(ws) = app.try_state::<commands::fs::WorkspaceState>() {
                    // This runs on the main thread inside a window procedure —
                    // see commands::window::lock for why it must not panic.
                    commands::window::lock(&ws.roots).remove(&label);
                }
                if let Some(lsp) = app.try_state::<LspState>() {
                    let servers = lsp.servers.clone();
                    tauri::async_runtime::spawn(async move {
                        commands::lsp::stop_lsp_for_label(servers, &label).await;
                    });
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
