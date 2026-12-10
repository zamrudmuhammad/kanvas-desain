mod claude;
mod mcp;
mod proxy;
mod watch;
mod workspace;

use claude::AgentState;
use mcp::McpState;
use proxy::ProxyState;
use watch::WatchState;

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
        .invoke_handler(tauri::generate_handler![
            claude::claude_status,
            claude::claude_set_path,
            claude::claude_install,
            claude::agent_run,
            claude::agent_cancel,
            claude::project_html,
            claude::project_write_html,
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
            proxy::proxy_url,
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|error| {
            eprintln!("Kanvas Desain gagal dijalankan: {error}");
            std::process::exit(1);
        });
}

fn main() {
    run();
}
