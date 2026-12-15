use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl};
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};

const SAFARI_UA: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

#[derive(Clone, Serialize)]
struct RepoWebviewUrlPayload {
    label: String,
    url: String,
}

#[tauri::command]
pub fn repo_webview_sync(
    app: AppHandle,
    label: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    if let Some(webview) = app.get_webview(&label) {
        if !visible || width <= 1.0 || height <= 1.0 {
            webview.hide().map_err(|e| e.to_string())?;
        } else {
            webview
                .set_position(LogicalPosition::new(x, y))
                .map_err(|e| e.to_string())?;
            webview
                .set_size(LogicalSize::new(width, height))
                .map_err(|e| e.to_string())?;
            webview.show().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }

    if !visible || width <= 1.0 || height <= 1.0 || url.trim().is_empty() {
        return Ok(());
    }

    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    let window = app
        .get_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    let app_for_nav = app.clone();
    let label_for_nav = label.clone();

    let builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed))
        .user_agent(SAFARI_UA)
        .on_page_load(move |_webview, payload| {
            if matches!(payload.event(), PageLoadEvent::Started | PageLoadEvent::Finished) {
                let _ = app_for_nav.emit_to(
                    "main",
                    "repo-webview-url",
                    RepoWebviewUrlPayload {
                        label: label_for_nav.clone(),
                        url: payload.url().to_string(),
                    },
                );
            }
        })
        .on_new_window(|_url, _features| NewWindowResponse::Allow);

    window
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(width, height),
        )
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
pub fn repo_webview_navigate(app: AppHandle, label: String, url: String) -> Result<(), String> {
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    webview.navigate(parsed).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn repo_webview_eval(app: AppHandle, label: String, script: String) -> Result<(), String> {
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    webview.eval(&script).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn repo_webview_close(app: AppHandle, label: String) -> Result<(), String> {
    if let Some(webview) = app.get_webview(&label) {
        webview.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn repo_webview_hide_all(app: AppHandle) -> Result<(), String> {
    for (label, webview) in app.webviews() {
        if label.starts_with("repo-browser-") {
            let _ = webview.hide();
        }
    }
    Ok(())
}
