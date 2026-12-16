mod browser;
mod capture;
mod claude;
mod git;
mod mcp;
mod proxy;
mod repo;
mod watch;
mod workspace;

use claude::AgentState;
use mcp::McpState;
use proxy::ProxyState;
use repo::RepoState;
use watch::WatchState;

/// macOS opens the window on whichever screen it likes, which is usually the laptop's, and at its default size. When an
/// external monitor is connected the window fills its work area instead (below the menu bar, above the Dock), so a rebuild
/// during development always comes back full-size on that monitor.
fn fill_external_monitor(window: &tauri::WebviewWindow) {
    let Ok(monitors) = window.available_monitors() else {
        return;
    };
    let is_builtin = |monitor: &tauri::Monitor| {
        monitor
            .name()
            .map(|name| {
                let name = name.to_lowercase();
                name.contains("built-in") || name.contains("color lcd")
            })
            .unwrap_or(false)
    };
    let Some(target) = monitors.iter().find(|monitor| !is_builtin(monitor)) else {
        return;
    };
    let area = target.work_area();
    let _ = window.set_position(tauri::PhysicalPosition::new(area.position.x, area.position.y));
    let _ = window.set_size(tauri::PhysicalSize::new(area.size.width, area.size.height));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Relaunching during development must not pull focus away from the editor/terminal.
    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(false);

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_macos_fps::init())
        .manage(AgentState::default())
        .manage(McpState::default())
        .manage(WatchState::default())
        .manage(ProxyState::default())
        .manage(RepoState::default())
        .setup(|app| {
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                fill_external_monitor(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            claude::claude_status,
            claude::claude_set_path,
            claude::claude_install,
            claude::agent_run,
            claude::agent_cancel,
            claude::project_html,
            claude::project_write_html,
            claude::project_asset_stamps,
            claude::project_asset_save,
            claude::project_asset_read,
            claude::project_design_read,
            claude::project_design_write,
            claude::project_notes_read,
            claude::project_notes_write,
            claude::design_scene_read,
            claude::design_scene_write,
            claude::project_attach,
            watch::watch_project,
            watch::project_pages,
            workspace::draft_create,
            workspace::folder_projects,
            workspace::folder_create,
            workspace::folder_add,
            workspace::folder_forget,
            workspace::project_remove,
            workspace::project_reveal,
            workspace::project_page_create,
            workspace::project_pages_delete,
            workspace::canvas_hub_list,
            workspace::canvas_hub_create,
            workspace::canvas_hub_move,
            workspace::canvas_hub_rename,
            workspace::concept_promote,
            workspace::concept_handoff,
            git::git_info,
            git::git_diff,
            git::git_commit,
            git::git_discard,
            git::git_fetch,
            git::git_pull,
            git::git_push,
            git::git_checkout,
            git::git_init,
            git::git_exclude_concepts,
            git::git_create_pr,
            git::git_checkout_pr,
            git::git_clone,
            git::git_generate_commit_message,
            git::git_worktree_add,
            git::git_worktree_remove,
            repo::repo_files,
            repo::repo_read_file,
            repo::repo_scripts,
            repo::repo_script_start,
            repo::repo_script_stop,
            repo::repo_script_list,
            repo::repo_local_servers,
            repo::repo_open_external,
            proxy::proxy_url,
            browser::repo_webview_sync,
            browser::repo_webview_navigate,
            browser::repo_webview_eval,
            browser::repo_webview_close,
            browser::repo_webview_hide_all,
            capture::page_capture,
            capture::page_cache_get,
            capture::page_cache_put,
            capture::page_cache_prune,
            capture::page_cache_forget,
            mcp::page_check_reply,
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|error| {
            eprintln!("Kanvas Desain gagal dijalankan: {error}");
            std::process::exit(1);
        })
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                use tauri::Manager;
                app.state::<RepoState>().stop_all();
            }
        });
}

fn main() {
    run();
}
