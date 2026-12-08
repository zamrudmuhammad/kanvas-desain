use std::fs;
use std::sync::Mutex;

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, State};

use crate::workspace;

#[derive(Default)]
pub struct WatchState(Mutex<Option<RecommendedWatcher>>);

const PREVIEW_EXTENSIONS: &[&str] = &[
    "html", "css", "js", "json", "svg", "png", "jpg", "jpeg", "webp", "gif",
];

/// Watch one project folder. Emits `project-changed` with the folder path when a page or asset changes.
/// Replaces the previous watch, so only the active project is watched.
#[tauri::command]
pub fn watch_project(
    app: AppHandle,
    state: State<'_, WatchState>,
    dir: String,
) -> Result<(), String> {
    let path = workspace::allowed_dir(&app, &dir)?;
    let emitter = app.clone();
    let key = dir.clone();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
        let Ok(event) = result else {
            return;
        };
        let relevant = event.paths.iter().any(|item| {
            item.extension()
                .and_then(|value| value.to_str())
                .map(|value| PREVIEW_EXTENSIONS.contains(&value))
                .unwrap_or(false)
        });
        if relevant {
            let _ = emitter.emit("project-changed", key.clone());
        }
    })
    .map_err(|error| error.to_string())?;
    watcher
        .watch(&path, RecursiveMode::NonRecursive)
        .map_err(|error| error.to_string())?;
    *state
        .0
        .lock()
        .map_err(|_| "Status watcher rusak".to_string())? = Some(watcher);
    Ok(())
}

/// HTML pages at the top level of a project folder. `index.html` comes first.
#[tauri::command]
pub fn project_pages(app: AppHandle, dir: String) -> Result<Vec<String>, String> {
    let path = workspace::allowed_dir(&app, &dir)?;
    let mut pages = Vec::new();
    for entry in fs::read_dir(&path).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.path().is_file() && name.ends_with(".html") && !name.starts_with('.') {
            pages.push(name);
        }
    }
    pages.sort_by_key(|name| (name.as_str() != "index.html", name.to_lowercase()));
    Ok(pages)
}
