mod claude;
mod watch;
mod workspace;

use claude::AgentState;
use tauri::Manager;
use watch::WatchState;

#[cfg(target_os = "macos")]
const ANNOTATE_BRIDGE_SCRIPT: &str = r##"
(() => {
  if (window.self === window.top) return;
  if (window.__kanvasAnnotateBridge) return;
  window.__kanvasAnnotateBridge = true;

  function describe(el) {
    const tag = el.tagName.toLowerCase();
    if (el.id) return tag + "#" + el.id;
    const cls = Array.from(el.classList || []).filter(Boolean).slice(0, 2);
    return cls.length > 0 ? tag + "." + cls.join(".") : tag;
  }

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.type !== "kanvas-annotate-query") return;
    const list = document.elementsFromPoint(data.x, data.y);
    const el =
      list.find((item) => item !== document.documentElement && item !== document.body) ||
      list.find((item) => item !== document.documentElement);
    if (!el) return;
    const r = el.getBoundingClientRect();
    window.parent.postMessage(
      {
        type: "kanvas-annotate-hit",
        id: data.id,
        select: Boolean(data.select),
        clientX: data.clientX,
        clientY: data.clientY,
        label: describe(el),
        rect: {
          x: r.left,
          y: r.top,
          width: Math.max(8, r.width),
          height: Math.max(8, r.height),
        },
      },
      "*",
    );
  });
})();
"##;

#[cfg(target_os = "macos")]
fn install_annotate_bridge(app: &tauri::AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(webview) = handle.get_webview_window("main") {
            let _ = webview.with_webview(|platform| {
                use objc2::{MainThreadMarker, MainThreadOnly};
                use objc2_foundation::NSString;
                use objc2_web_kit::{WKUserScript, WKUserScriptInjectionTime, WKWebView};

                // SAFETY: inner() adalah WKWebView webview utama dan dijalankan di main thread.
                unsafe {
                    let mtm = MainThreadMarker::new_unchecked();
                    let view = &*(platform.inner() as *const WKWebView);
                    let controller = view.configuration().userContentController();
                    let source = NSString::from_str(ANNOTATE_BRIDGE_SCRIPT);
                    let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
                        WKUserScript::alloc(mtm),
                        &source,
                        WKUserScriptInjectionTime::AtDocumentEnd,
                        false,
                    );
                    controller.addUserScript(&script);
                }
            });
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(target_os = "macos")]
            install_annotate_bridge(app.handle());
            Ok(())
        })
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
