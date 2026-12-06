mod claude;
mod watch;
mod workspace;

use claude::AgentState;
use watch::WatchState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AgentState::default())
        .manage(WatchState::default())
        .invoke_handler(tauri::generate_handler![
            claude::claude_status,
            claude::claude_set_path,
            claude::claude_install,
            claude::agent_run,
            claude::agent_cancel,
            claude::project_html,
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
