use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

const ROOT_NAME: &str = "Kanvas Desain";
/// Work subfolder inside an added folder. An existing one is reused and never deleted.
const DESIGN_WORK_SUBDIR: &str = "_concepts";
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
        let legacy = base.join(LEGACY_WORK_SUBDIR);
        if legacy.is_dir() && !work.exists() {
            let _ = fs::rename(&legacy, &work);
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
        let dir = base.join(format!("proyek-{nanos:x}"));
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
    let target = if name == Some(DESIGN_WORK_SUBDIR) || name == Some(LEGACY_WORK_SUBDIR) {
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

/// Promote a Concept (`draft_dir`) into a real Project folder (`<target>/_concepts/`), optionally initializing Git and moving vs copying.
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

/// Copy a Concept folder's files into `<target_repo_dir>/_concepts/<slug>/` for handoff into an existing Project.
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

/// Create a blank page at the top level of a project folder, using the first free `halaman-N.html`.
/// Runs off the async runtime, like `folder_clone`.
#[tauri::command]
pub async fn project_page_create(app: AppHandle, dir: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let root = allowed_dir(&app, &dir)?;
        let mut index = 1;
        let name = loop {
            let candidate = format!("halaman-{index}.html");
            if !root.join(&candidate).exists() {
                break candidate;
            }
            index += 1;
        };
        let body = "<!doctype html>\n<html lang=\"id\">\n<head>\n  <meta charset=\"UTF-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n  <title>Halaman baru</title>\n</head>\n<body>\n</body>\n</html>\n";
        fs::write(root.join(&name), body).map_err(|error| error.to_string())?;
        Ok(name)
    })
    .await
    .map_err(|error| error.to_string())?
}
