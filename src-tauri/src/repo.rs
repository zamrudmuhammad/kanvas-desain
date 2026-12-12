use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::{BufRead, BufReader};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};

use crate::workspace;

const MAX_REPO_FILES: usize = 1500;
const MAX_READ_BYTES: usize = 128 * 1024;
const MAX_LOG_LINES: usize = 200;

const IGNORE_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".turbo",
    ".cache",
];

const DEV_PORTS: &[u16] = &[
    3000, 3001, 3002, 4000, 4005, 4321, 5173, 5174, 5175, 8000, 8080, 8888, 9000,
];

pub struct RunningScript {
    pub id: String,
    pub dir: String,
    pub name: String,
    pub child: Child,
    pub logs: Arc<Mutex<VecDeque<String>>>,
}

#[derive(Default)]
pub struct RepoState {
    pub scripts: Mutex<HashMap<String, RunningScript>>,
}

impl RepoState {
    pub fn stop_all(&self) {
        if let Ok(mut map) = self.scripts.lock() {
            for (_, mut entry) in map.drain() {
                let _ = entry.child.kill();
                let _ = entry.child.wait();
            }
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoFileEntry {
    pub path: String,
    pub size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoFileContent {
    pub path: String,
    pub content: String,
    pub omitted_reason: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectScript {
    pub name: String,
    pub command: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningScriptInfo {
    pub id: String,
    pub dir: String,
    pub name: String,
    pub running: bool,
    pub logs: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServerInfo {
    pub port: u16,
    pub url: String,
}

fn collect_files(root: &Path, current: &Path, out: &mut Vec<RepoFileEntry>) {
    if out.len() >= MAX_REPO_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(current) else {
        return;
    };
    let mut items: Vec<_> = entries.filter_map(Result::ok).collect();
    items.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());
    for entry in items {
        if out.len() >= MAX_REPO_FILES {
            break;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if path.is_dir() {
            if IGNORE_DIRS.contains(&name.as_str()) {
                continue;
            }
            collect_files(root, &path, out);
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or(name);
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(RepoFileEntry { path: rel, size });
        }
    }
}

#[tauri::command]
pub async fn repo_files(app: AppHandle, dir: String) -> Result<Vec<RepoFileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = workspace::allowed_dir(&app, &dir)?;
        let mut out = Vec::new();
        collect_files(&root, &root, &mut out);
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn repo_read_file(app: AppHandle, dir: String, path: String) -> Result<RepoFileContent, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = workspace::allowed_dir(&app, &dir)?;
        if path.trim().is_empty() || path.contains("..") || path.contains('\0') {
            return Err("Path berkas tidak valid".into());
        }
        let full = fs::canonicalize(root.join(&path)).map_err(|_| "Berkas tidak ditemukan".to_string())?;
        if !full.starts_with(&root) || !full.is_file() {
            return Err("Berkas di luar folder proyek".into());
        }
        let size = fs::metadata(&full).map(|m| m.len() as usize).unwrap_or(0);
        if size > MAX_READ_BYTES {
            return Ok(RepoFileContent {
                path,
                content: String::new(),
                omitted_reason: Some("Berkas terlalu besar untuk pratinjau (>128KB).".into()),
            });
        }
        let bytes = fs::read(&full).map_err(|e| e.to_string())?;
        if bytes.contains(&0) {
            return Ok(RepoFileContent {
                path,
                content: String::new(),
                omitted_reason: Some("Berkas binary tidak dapat ditampilkan sebagai teks.".into()),
            });
        }
        Ok(RepoFileContent {
            path,
            content: String::from_utf8_lossy(&bytes).into_owned(),
            omitted_reason: None,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn repo_scripts(app: AppHandle, dir: String) -> Result<Vec<ProjectScript>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = workspace::allowed_dir(&app, &dir)?;
        let pkg_path = root.join("package.json");
        let Ok(raw) = fs::read_to_string(pkg_path) else {
            return Ok(Vec::new());
        };
        let Ok(val) = serde_json::from_str::<Value>(&raw) else {
            return Ok(Vec::new());
        };
        let Some(scripts) = val.get("scripts").and_then(Value::as_object) else {
            return Ok(Vec::new());
        };
        let mut list: Vec<ProjectScript> = scripts
            .iter()
            .filter_map(|(k, v)| {
                v.as_str().map(|cmd| ProjectScript {
                    name: k.clone(),
                    command: cmd.to_string(),
                })
            })
            .collect();
        list.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(list)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn push_log(logs: &Arc<Mutex<VecDeque<String>>>, line: String) {
    if let Ok(mut q) = logs.lock() {
        if q.len() >= MAX_LOG_LINES {
            q.pop_front();
        }
        q.push_back(line);
    }
}

#[tauri::command]
pub fn repo_script_start(
    app: AppHandle,
    state: State<'_, RepoState>,
    dir: String,
    name: String,
) -> Result<RunningScriptInfo, String> {
    let root = workspace::allowed_dir(&app, &dir)?;
    let clean = name.trim();
    if clean.is_empty() || clean.contains(['/', '\\', ' ', ';', '&', '|']) {
        return Err("Nama script tidak valid".into());
    }
    let id = format!("{}::{}", root.display(), clean);
    let mut map = state.scripts.lock().map_err(|_| "Status script rusak".to_string())?;
    if let Some(existing) = map.get_mut(&id) {
        if let Ok(None) = existing.child.try_wait() {
            let logs = existing
                .logs
                .lock()
                .map(|q| q.iter().cloned().collect())
                .unwrap_or_default();
            return Ok(RunningScriptInfo {
                id,
                dir: existing.dir.clone(),
                name: existing.name.clone(),
                running: true,
                logs,
            });
        }
        map.remove(&id);
    }

    let runner = if root.join("pnpm-lock.yaml").is_file() {
        "pnpm"
    } else if root.join("yarn.lock").is_file() {
        "yarn"
    } else if root.join("bun.lockb").is_file() || root.join("bun.lock").is_file() {
        "bun"
    } else {
        "npm"
    };

    let mut cmd = Command::new(runner);
    cmd.current_dir(&root)
        .args(["run", clean])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("Gagal menjalankan {runner} run {clean}: {e}"))?;
    let logs = Arc::new(Mutex::new(VecDeque::with_capacity(MAX_LOG_LINES)));
    if let Some(stdout) = child.stdout.take() {
        let log_ref = Arc::clone(&logs);
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                push_log(&log_ref, line);
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        let log_ref = Arc::clone(&logs);
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                push_log(&log_ref, line);
            }
        });
    }

    let dir_str = root.display().to_string();
    map.insert(
        id.clone(),
        RunningScript {
            id: id.clone(),
            dir: dir_str.clone(),
            name: clean.to_string(),
            child,
            logs: Arc::clone(&logs),
        },
    );
    Ok(RunningScriptInfo {
        id,
        dir: dir_str,
        name: clean.to_string(),
        running: true,
        logs: Vec::new(),
    })
}

#[tauri::command]
pub fn repo_script_stop(state: State<'_, RepoState>, id: String) -> Result<(), String> {
    let mut map = state.scripts.lock().map_err(|_| "Status script rusak".to_string())?;
    if let Some(mut entry) = map.remove(&id) {
        let _ = entry.child.kill();
        let _ = entry.child.wait();
    }
    Ok(())
}

#[tauri::command]
pub fn repo_script_list(state: State<'_, RepoState>, dir: Option<String>) -> Result<Vec<RunningScriptInfo>, String> {
    let mut map = state.scripts.lock().map_err(|_| "Status script rusak".to_string())?;
    let mut out = Vec::new();
    for entry in map.values_mut() {
        if let Some(ref filter_dir) = dir {
            if &entry.dir != filter_dir {
                continue;
            }
        }
        let running = matches!(entry.child.try_wait(), Ok(None));
        let logs = entry
            .logs
            .lock()
            .map(|q| q.iter().cloned().collect())
            .unwrap_or_default();
        out.push(RunningScriptInfo {
            id: entry.id.clone(),
            dir: entry.dir.clone(),
            name: entry.name.clone(),
            running,
            logs,
        });
    }
    Ok(out)
}

#[tauri::command]
pub async fn repo_local_servers() -> Vec<LocalServerInfo> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut out = Vec::new();
        for &port in DEV_PORTS {
            let addr = SocketAddr::from(([127, 0, 0, 1], port));
            if TcpStream::connect_timeout(&addr, Duration::from_millis(35)).is_ok() {
                out.push(LocalServerInfo {
                    port,
                    url: format!("http://localhost:{port}"),
                });
            }
        }
        out
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub fn repo_open_external(app: AppHandle, dir: String, target: String) -> Result<(), String> {
    if target.starts_with("https://") || target.starts_with("http://") {
        #[cfg(target_os = "macos")]
        {
            Command::new("open").arg(&target).spawn().map_err(|e| e.to_string())?;
            return Ok(());
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = dir;
            return Err("Buka URL eksternal hanya didukung di macOS saat ini".into());
        }
    }

    let path: PathBuf = workspace::allowed_dir(&app, &dir)?;
    #[cfg(target_os = "macos")]
    {
        let res = match target.as_str() {
            "finder" => Command::new("open").arg(&path).spawn(),
            "terminal" => Command::new("open").args(["-a", "Terminal"]).arg(&path).spawn(),
            "cursor" => Command::new("open").args(["-a", "Cursor"]).arg(&path).spawn(),
            "zed" => Command::new("open").args(["-a", "Zed"]).arg(&path).spawn(),
            "vscode" => Command::new("open").args(["-a", "Visual Studio Code"]).arg(&path).spawn(),
            _ => return Err("Target aplikasi tidak dikenal".into()),
        };
        res.map_err(|e| format!("Gagal membuka {target}: {e}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (path, target);
        Err("Membuka aplikasi eksternal belum didukung di OS ini".into())
    }
}
