mod claude;
mod proxy;
mod watch;
mod workspace;

use claude::AgentState;
use proxy::ProxyState;
use watch::WatchState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let cef = tauri_runtime_cef::Cef::default()
        .command_line_arg("enable-gpu-rasterization", None::<String>)
        .command_line_arg("enable-zero-copy", None::<String>)
        .command_line_arg("ignore-gpu-blocklist", None::<String>);

    #[cfg(target_os = "macos")]
    let cef = cef.command_line_arg("use-angle", Some("metal"));

    tauri::Builder::default()
        .runtime(cef)
        .plugin(tauri_plugin_dialog::init())
        .manage(AgentState::default())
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
            workspace::folder_clone,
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

#[tauri_runtime_cef::cef_entry_point]
fn main() {
    run();
}
