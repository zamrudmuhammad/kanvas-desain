use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

const ROOT_NAME: &str = "Kanvas Desain";
/// Work subfolder inside an added folder. An existing one is reused and never deleted.
const DESIGN_WORK_SUBDIR: &str = "_canvas";
const LEGACY_CONCEPTS_SUBDIR: &str = "_concepts";
const LEGACY_WORK_SUBDIR: &str = "_design-concept";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    name: String,
    dir: String,
    repo_dir: String,
    has_index: bool,
    external: bool,
}

fn root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let documents = app
        .path()
        .document_dir()
        .map_err(|error| error.to_string())?;
    Ok(documents.join(ROOT_NAME))
}

fn drafts_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    Ok(data.join("projects"))
}

pub fn worktrees_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    Ok(data.join("worktrees"))
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let config = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    Ok(config.join("folders.json"))
}

/// Folders the user added from elsewhere on disk, as absolute paths.
fn external_dirs(app: &AppHandle) -> Vec<String> {
    let Ok(path) = config_path(app) else {
        return Vec::new();
    };
    let Ok(bytes) = fs::read(path) else {
        return Vec::new();
    };
    let Ok(value) = serde_json::from_slice::<Value>(&bytes) else {
        return Vec::new();
    };
    value
        .get("external")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

fn save_external(app: &AppHandle, dirs: &[String]) -> Result<(), String> {
    let path = config_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, json!({ "external": dirs }).to_string()).map_err(|error| error.to_string())?;
    fs::rename(&temp, &path).map_err(|error| error.to_string())
}

/// A folder name is one path segment: no separators, no dot-prefix, no traversal.
fn validate_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    let valid = !name.is_empty()
        && name.len() <= 120
        && !name.starts_with('.')
        && !name.contains(['/', '\\', ':', '\0']);
    if valid {
        Ok(name)
    } else {
        Err("Nama folder tidak valid".into())
    }
}

/// The agent and the app only touch folders inside the root, the drafts store,
/// or folders the user added explicitly.
fn ensure_allowed(app: &AppHandle, dir: &str) -> Result<PathBuf, String> {
    let path = fs::canonicalize(dir).map_err(|_| "Folder proyek tidak ditemukan".to_string())?;
    for base in [root_dir(app)?, drafts_dir(app)?, worktrees_dir(app)?] {
        let Ok(base) = fs::canonicalize(&base) else {
            continue;
        };
        if path != base && path.starts_with(&base) {
            return Ok(path);
        }
    }
    for external in external_dirs(app) {
        if let Ok(base) = fs::canonicalize(&external)
            && (path == base || path.starts_with(&base))
        {
            return Ok(path);
        }
    }
    Err("Folder proyek di luar lokasi yang diizinkan".into())
}

fn work_dir_for(base: &Path, origin: &Origin) -> PathBuf {
    match origin {
        Origin::Root => base.to_path_buf(),
        Origin::External => base.join(DESIGN_WORK_SUBDIR),
    }
}

fn ensure_work_dir(base: &Path, origin: &Origin) -> Result<PathBuf, String> {
    let work = work_dir_for(base, origin);
    if matches!(origin, Origin::External) {
        for legacy_name in [LEGACY_CONCEPTS_SUBDIR, LEGACY_WORK_SUBDIR] {
            let legacy = base.join(legacy_name);
            if legacy.is_dir() && !work.exists() {
                let _ = fs::rename(&legacy, &work);
            }
        }
        if !work.exists() {
            fs::create_dir_all(&work).map_err(|error| error.to_string())?;
        }
    }
    Ok(work)
}

fn is_external(app: &AppHandle, path: &Path) -> bool {
    external_dirs(app).iter().any(|dir| {
        fs::canonicalize(dir)
            .map(|base| {
                base == path
                    || base.join(DESIGN_WORK_SUBDIR) == path
                    || base.join(LEGACY_CONCEPTS_SUBDIR) == path
                    || base.join(LEGACY_WORK_SUBDIR) == path
            })
            .unwrap_or(false)
    })
}

/// macOS: move to the user's Trash so a mistaken delete can be undone.
/// Other platforms have no Trash path here, so the folder is removed.
fn remove_project_dir(path: &Path) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or("HOME tidak ditemukan")?;
        let trash = home.join(".Trash");
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or("Nama folder tidak valid")?;
        let mut target = trash.join(name);
        let mut index = 2;
        while target.exists() {
            target = trash.join(format!("{name} {index}"));
            index += 1;
        }
        return fs::rename(path, target).map_err(|error| error.to_string());
    }
    fs::remove_dir_all(path).map_err(|error| error.to_string())
}

/// Where a folder came from: the managed root, or a folder the user added from elsewhere.
enum Origin {
    Root,
    External,
}

fn folder_entry(path: &Path, origin: Origin) -> Folder {
    let work = work_dir_for(path, &origin);
    Folder {
        name: path
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_default(),
        dir: work.display().to_string(),
        repo_dir: path.display().to_string(),
        has_index: work.join("index.html").is_file(),
        external: matches!(origin, Origin::External),
    }
}

#[tauri::command]
pub fn draft_create(app: AppHandle) -> Result<String, String> {
    let base = drafts_dir(&app)?;
    fs::create_dir_all(&base).map_err(|error| error.to_string())?;
    loop {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_nanos();
        let dir = base.join(format!("project-{nanos:x}"));
        if !dir.exists() {
            fs::create_dir(&dir).map_err(|error| error.to_string())?;
            return Ok(dir.display().to_string());
        }
    }
}

#[tauri::command]
pub fn folder_projects(app: AppHandle) -> Result<Vec<Folder>, String> {
    let root = root_dir(&app)?;
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    let mut folders = Vec::new();
    for entry in fs::read_dir(&root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        let hidden = entry.file_name().to_string_lossy().starts_with('.');
        if path.is_dir() && !hidden {
            folders.push(folder_entry(&path, Origin::Root));
        }
    }
    for dir in external_dirs(&app) {
        if let Ok(path) = fs::canonicalize(&dir)
            && path.is_dir()
        {
            let _ = ensure_work_dir(&path, &Origin::External);
            folders.push(folder_entry(&path, Origin::External));
        }
    }
    folders.sort_by_key(|folder| folder.name.to_lowercase());
    Ok(folders)
}

#[tauri::command]
pub fn folder_create(app: AppHandle, name: String) -> Result<Folder, String> {
    let name = validate_name(&name)?;
    let root = root_dir(&app)?;
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    let dir = root.join(name);
    if dir.exists() {
        return Err("Nama folder sudah dipakai".into());
    }
    fs::create_dir(&dir).map_err(|error| error.to_string())?;
    Ok(folder_entry(&dir, Origin::Root))
}

/// Add an existing folder chosen with the native picker. Its files stay where they are.
#[tauri::command]
pub fn folder_add(app: AppHandle, dir: String) -> Result<Folder, String> {
    let path = fs::canonicalize(&dir).map_err(|_| "Folder tidak ditemukan".to_string())?;
    if !path.is_dir() {
        return Err("Pilih folder, bukan berkas".into());
    }
    ensure_work_dir(&path, &Origin::External)?;
    let display = path.display().to_string();
    let mut dirs = external_dirs(&app);
    if !dirs.contains(&display) {
        dirs.push(display);
        save_external(&app, &dirs)?;
    }
    Ok(folder_entry(&path, Origin::External))
}

/// Remove an added folder from the sidebar list only. The folder stays on disk.
#[tauri::command]
pub fn folder_forget(app: AppHandle, dir: String) -> Result<(), String> {
    let path = fs::canonicalize(&dir).map_err(|_| "Folder tidak ditemukan".to_string())?;
    let name = path.file_name().and_then(|n| n.to_str());
    let target = if name == Some(DESIGN_WORK_SUBDIR)
        || name == Some(LEGACY_CONCEPTS_SUBDIR)
        || name == Some(LEGACY_WORK_SUBDIR)
    {
        path.parent().unwrap_or(&path).to_path_buf()
    } else {
        path
    };
    let display = target.display().to_string();
    let dirs: Vec<String> = external_dirs(&app)
        .into_iter()
        .filter(|item| item != &display)
        .collect();
    save_external(&app, &dirs)
}

/// Move a draft or a root folder to the Trash. Added folders are never moved; use `folder_forget`.
#[tauri::command]
pub fn project_remove(app: AppHandle, dir: String) -> Result<(), String> {
    let path = ensure_allowed(&app, &dir)?;
    if is_external(&app, &path) {
        return Err("Folder ini ditambahkan dari luar. Lepas dari daftar, bukan dihapus.".into());
    }
    remove_project_dir(&path)
}

/// Shared check for commands that read or write inside a project folder.
pub fn allowed_dir(app: &AppHandle, dir: &str) -> Result<PathBuf, String> {
    ensure_allowed(app, dir)
}

pub fn default_projects_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let root = root_dir(app)?;
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    Ok(root)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let ty = entry.file_type().map_err(|e| e.to_string())?;
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if ty.is_file() {
            fs::copy(entry.path(), &target).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Promote a Concept (`draft_dir`) into a real Project folder (`<target>/_canvas/`), optionally initializing Git and moving vs copying.
#[tauri::command]
pub fn concept_promote(
    app: AppHandle,
    draft_dir: String,
    target_parent: Option<String>,
    name: String,
    init_git: bool,
    move_source: bool,
) -> Result<Folder, String> {
    let src = ensure_allowed(&app, &draft_dir)?;
    let clean_name = validate_name(&name)?;
    let root = default_projects_dir(&app)?;
    let (parent, origin) = match target_parent {
        Some(p) if !p.trim().is_empty() => {
            let custom = fs::canonicalize(p.trim()).map_err(|_| "Folder tujuan tidak ditemukan".to_string())?;
            if !custom.is_dir() {
                return Err("Tujuan harus berupa folder".into());
            }
            let is_root = fs::canonicalize(&root).map(|r| r == custom).unwrap_or(false);
            (custom, if is_root { Origin::Root } else { Origin::External })
        }
        _ => (root, Origin::Root),
    };

    let project_dir = parent.join(clean_name);
    if project_dir.exists() {
        return Err("Nama folder proyek sudah dipakai".into());
    }
    fs::create_dir_all(&project_dir).map_err(|e| e.to_string())?;
    let concepts_dir = project_dir.join(DESIGN_WORK_SUBDIR);
    copy_dir_recursive(&src, &concepts_dir)?;

    if init_git {
        let _ = std::process::Command::new("git")
            .current_dir(&project_dir)
            .arg("init")
            .output();
    }

    if matches!(origin, Origin::External) {
        let canonical = fs::canonicalize(&project_dir).map_err(|e| e.to_string())?;
        let display = canonical.display().to_string();
        let mut dirs = external_dirs(&app);
        if !dirs.contains(&display) {
            dirs.push(display);
            save_external(&app, &dirs)?;
        }
    }

    if move_source {
        let _ = remove_project_dir(&src);
    }

    Ok(Folder {
        name: clean_name.to_string(),
        dir: concepts_dir.display().to_string(),
        repo_dir: project_dir.display().to_string(),
        has_index: concepts_dir.join("index.html").is_file(),
        external: matches!(origin, Origin::External),
    })
}

/// Copy a Concept folder's files into `<target_repo_dir>/_canvas/<slug>/` for handoff into an existing Project.
#[tauri::command]
pub fn concept_handoff(
    app: AppHandle,
    source_dir: String,
    target_repo_dir: String,
    slug: String,
) -> Result<String, String> {
    let src = ensure_allowed(&app, &source_dir)?;
    let target_repo = ensure_allowed(&app, &target_repo_dir)?;
    let clean_slug = validate_name(&slug)?;
    let dest = target_repo.join(DESIGN_WORK_SUBDIR).join(clean_slug);
    copy_dir_recursive(&src, &dest)?;
    Ok(dest.display().to_string())
}

/// A page is one HTML file name at the top level of a project folder.
pub fn page_name(page: &str) -> Result<&str, String> {
    let valid = page.ends_with(".html")
        && page.len() <= 120
        && !page.starts_with('.')
        && !page.contains(['/', '\\', ':', '\0']);
    if valid {
        Ok(page)
    } else {
        Err("Nama halaman tidak valid".into())
    }
}

/// Show a page in Finder with its file selected. macOS only.
#[tauri::command]
pub fn project_reveal(app: AppHandle, dir: String, page: String) -> Result<(), String> {
    let root = allowed_dir(&app, &dir)?;
    let target = if page.trim().is_empty() {
        if !root.is_dir() {
            return Err("Folder proyek tidak ditemukan".into());
        }
        root
    } else {
        let file = root.join(page_name(&page)?);
        if !file.is_file() {
            return Err("Berkas halaman tidak ditemukan".into());
        }
        file
    };

    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        if target.is_file() {
            cmd.arg("-R");
        }
        cmd.arg(&target).spawn().map_err(|error| error.to_string())?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&target)
            .spawn()
            .map_err(|error| error.to_string())?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map_err(|error| error.to_string())?;
        Ok(())
    }
}

/// Create a blank page at the top level of a project folder, using the first free `page-N.html`.
/// Runs off the async runtime, like `folder_clone`.
#[tauri::command]
pub async fn project_page_create(app: AppHandle, dir: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let root = allowed_dir(&app, &dir)?;
        let mut index = 1;
        let name = loop {
            let candidate = format!("page-{index}.html");
            if !root.join(&candidate).exists() {
                break candidate;
            }
            index += 1;
        };
        let body = "<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"UTF-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n  <title>New page</title>\n</head>\n<body>\n</body>\n</html>\n";
        fs::write(root.join(&name), body).map_err(|error| error.to_string())?;
        Ok(name)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Move a list of top-level HTML page files inside a project folder to `.trash` before permanent deletion.
#[tauri::command]
pub async fn project_pages_delete(app: AppHandle, dir: String, files: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let root = allowed_dir(&app, &dir)?;
        let trash_dir = root.join(".trash");
        for file in files {
            let clean = std::path::Path::new(&file)
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or_else(|| format!("Invalid page filename: {file}"))?;
            let lower = clean.to_ascii_lowercase();
            if !lower.ends_with(".html") && !lower.ends_with(".htm") {
                return Err(format!("Only HTML files can be deleted: {clean}"));
            }
            let target = root.join(clean);
            if target.is_file() {
                fs::create_dir_all(&trash_dir).map_err(|error| error.to_string())?;
                let mut dest = trash_dir.join(clean);
                if dest.exists() {
                    let ts = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_secs())
                        .unwrap_or(0);
                    dest = trash_dir.join(format!("{ts}-{clean}"));
                }
                fs::rename(&target, &dest).map_err(|error| error.to_string())?;
            }
        }
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasHubEntry {
    pub kind: String,
    pub name: String,
    pub dir: String,
    pub page_count: usize,
    pub child_count: usize,
    pub updated_at: u64,
    pub preview_htmls: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasHubList {
    pub entries: Vec<CanvasHubEntry>,
    pub root_page_count: usize,
    pub root_preview_htmls: Vec<String>,
}

fn dir_modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn is_html_file(path: &Path) -> bool {
    path.is_file()
        && matches!(
            path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref(),
            Some("html") | Some("htm")
        )
}

fn collect_preview_htmls(paths: &mut Vec<PathBuf>) -> Vec<String> {
    paths.sort();
    paths
        .iter()
        .take(3)
        .filter_map(|p| fs::read_to_string(p).ok())
        .collect()
}

#[tauri::command]
pub fn canvas_hub_list(app: AppHandle, dir: String) -> Result<CanvasHubList, String> {
    let root = allowed_dir(&app, &dir)?;
    let mut entries = Vec::new();
    let mut root_page_count = 0usize;
    let mut root_html_paths: Vec<PathBuf> = Vec::new();

    let read = fs::read_dir(&root).map_err(|e| e.to_string())?;
    for entry in read.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if is_html_file(&path) {
            root_page_count += 1;
            root_html_paths.push(path);
            continue;
        }
        if !path.is_dir() || name == "assets" || name == "node_modules" {
            continue;
        }

        let mut page_count = 0usize;
        let mut child_count = 0usize;
        let mut latest_ms = dir_modified_ms(&path);
        let mut html_paths: Vec<PathBuf> = Vec::new();

        if let Ok(sub_read) = fs::read_dir(&path) {
            for sub in sub_read.flatten() {
                let sp = sub.path();
                let sname = sub.file_name().to_string_lossy().to_string();
                if sname.starts_with('.') {
                    continue;
                }
                latest_ms = latest_ms.max(dir_modified_ms(&sp));
                if is_html_file(&sp) {
                    page_count += 1;
                    html_paths.push(sp);
                } else if sp.is_dir() && sname != "assets" && sname != "node_modules" {
                    child_count += 1;
                }
            }
        }

        let is_folder = path.join(".kanvas-folder").is_file() || (child_count > 0 && page_count == 0);
        let preview_htmls = if !is_folder {
            collect_preview_htmls(&mut html_paths)
        } else {
            Vec::new()
        };

        entries.push(CanvasHubEntry {
            kind: if is_folder { "folder".into() } else { "project".into() },
            name,
            dir: path.display().to_string(),
            page_count,
            child_count,
            updated_at: latest_ms,
            preview_htmls,
        });
    }

    entries.sort_by(|a, b| {
        b.kind
            .cmp(&a.kind)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(CanvasHubList {
        entries,
        root_page_count,
        root_preview_htmls: collect_preview_htmls(&mut root_html_paths),
    })
}

#[tauri::command]
pub fn canvas_hub_create(
    app: AppHandle,
    parent_dir: String,
    name: String,
    kind: String,
) -> Result<CanvasHubEntry, String> {
    let parent = allowed_dir(&app, &parent_dir)?;
    let clean = validate_name(&name)?;
    let target = parent.join(&clean);
    if target.exists() {
        return Err("Folder or project name already exists".into());
    }
    fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    let is_folder = kind == "folder";
    if is_folder {
        fs::write(target.join(".kanvas-folder"), "").map_err(|e| e.to_string())?;
    }
    Ok(CanvasHubEntry {
        kind: if is_folder { "folder".into() } else { "project".into() },
        name: clean.to_string(),
        dir: target.display().to_string(),
        page_count: 0,
        child_count: 0,
        updated_at: dir_modified_ms(&target),
        preview_htmls: Vec::new(),
    })
}

#[tauri::command]
pub fn canvas_hub_move(
    app: AppHandle,
    from_dir: String,
    target_parent_dir: String,
) -> Result<CanvasHubEntry, String> {
    let from = allowed_dir(&app, &from_dir)?;
    let target_parent = allowed_dir(&app, &target_parent_dir)?;
    if !from.is_dir() || !target_parent.is_dir() {
        return Err("Source or destination is not a directory".into());
    }
    if target_parent == from || target_parent.starts_with(&from) {
        return Err("Cannot move a folder into itself".into());
    }
    let name = from
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid folder name".to_string())?
        .to_string();
    let dest = target_parent.join(&name);
    if dest == from {
        return Err("Item is already in this folder".into());
    }
    if dest.exists() {
        return Err("An item with this name already exists in the destination".into());
    }
    fs::rename(&from, &dest).map_err(|e| e.to_string())?;

    let mut page_count = 0usize;
    let mut child_count = 0usize;
    let mut latest_ms = dir_modified_ms(&dest);
    let mut html_paths: Vec<PathBuf> = Vec::new();
    if let Ok(sub_read) = fs::read_dir(&dest) {
        for sub in sub_read.flatten() {
            let sp = sub.path();
            let sname = sub.file_name().to_string_lossy().to_string();
            if sname.starts_with('.') {
                continue;
            }
            latest_ms = latest_ms.max(dir_modified_ms(&sp));
            if is_html_file(&sp) {
                page_count += 1;
                html_paths.push(sp);
            } else if sp.is_dir() && sname != "assets" && sname != "node_modules" {
                child_count += 1;
            }
        }
    }
    let is_folder = dest.join(".kanvas-folder").is_file() || (child_count > 0 && page_count == 0);
    let preview_htmls = if !is_folder {
        collect_preview_htmls(&mut html_paths)
    } else {
        Vec::new()
    };

    Ok(CanvasHubEntry {
        kind: if is_folder { "folder".into() } else { "project".into() },
        name,
        dir: dest.display().to_string(),
        page_count,
        child_count,
        updated_at: latest_ms,
        preview_htmls,
    })
}

#[tauri::command]
pub fn canvas_hub_rename(
    app: AppHandle,
    dir: String,
    new_name: String,
) -> Result<CanvasHubEntry, String> {
    let from = allowed_dir(&app, &dir)?;
    let parent = from
        .parent()
        .ok_or_else(|| "Invalid folder path".to_string())?;
    let clean = validate_name(&new_name)?;
    let dest = parent.join(&clean);
    if dest != from {
        if dest.exists() {
            return Err("A folder or project with this name already exists".into());
        }
        fs::rename(&from, &dest).map_err(|e| e.to_string())?;
    }

    let mut page_count = 0usize;
    let mut child_count = 0usize;
    let mut latest_ms = dir_modified_ms(&dest);
    let mut html_paths: Vec<PathBuf> = Vec::new();
    if let Ok(sub_read) = fs::read_dir(&dest) {
        for sub in sub_read.flatten() {
            let sp = sub.path();
            let sname = sub.file_name().to_string_lossy().to_string();
            if sname.starts_with('.') {
                continue;
            }
            latest_ms = latest_ms.max(dir_modified_ms(&sp));
            if is_html_file(&sp) {
                page_count += 1;
                html_paths.push(sp);
            } else if sp.is_dir() && sname != "assets" && sname != "node_modules" {
                child_count += 1;
            }
        }
    }
    let is_folder = dest.join(".kanvas-folder").is_file() || (child_count > 0 && page_count == 0);
    let preview_htmls = if !is_folder {
        collect_preview_htmls(&mut html_paths)
    } else {
        Vec::new()
    };

    Ok(CanvasHubEntry {
        kind: if is_folder { "folder".into() } else { "project".into() },
        name: clean.to_string(),
        dir: dest.display().to_string(),
        page_count,
        child_count,
        updated_at: latest_ms,
        preview_htmls,
    })
}
