mod proxy;

use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::{header, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use proxy::ProxyState;
use rust_embed::Embed;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::broadcast;

const APP_ID: &str = "dev.kanvas.desktop";
const ROOT_NAME: &str = "Kanvas Desain";
const SYSTEM_PROMPT: &str = include_str!("../../../src-tauri/src/system_prompt.md");
const TOOLS: &str = "Read,Write,Edit,Glob,Grep";
const MAX_TURNS: &str = "12";
const STDERR_TAIL_BYTES: usize = 2000;
const MODEL_IDS: &[&str] = &[
    "claude-fable-5-2",
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
    "claude-opus-5",
    "claude-sonnet-5",
    "claude-haiku-4-5",
];
const EFFORT_LEVELS: &[&str] = &["low", "medium", "high", "max"];
const PERMISSION_MODES: &[&str] = &["plan", "acceptEdits", "bypassPermissions"];
const PREVIEW_EXTENSIONS: &[&str] = &[
    "html", "css", "js", "svg", "png", "jpg", "jpeg", "webp", "gif",
];

#[derive(Embed)]
#[folder = "../../dist"]
struct Assets;

#[derive(Clone)]
struct AppState {
    events: broadcast::Sender<String>,
    agent_child: Arc<Mutex<Option<Child>>>,
    watcher: Arc<Mutex<Option<RecommendedWatcher>>>,
    proxy: Arc<ProxyState>,
}

impl AppState {
    fn new() -> Self {
        let (events, _) = broadcast::channel(256);
        Self {
            events,
            agent_child: Arc::new(Mutex::new(None)),
            watcher: Arc::new(Mutex::new(None)),
            proxy: Arc::new(ProxyState::default()),
        }
    }

    fn emit(&self, name: &str, payload: Value) {
        let msg = json!({ "event": name, "payload": payload }).to_string();
        let _ = self.events.send(msg);
    }
}

fn api_err(message: impl Into<String>) -> (StatusCode, String) {
    (StatusCode::BAD_REQUEST, message.into())
}

fn root_dir() -> Result<PathBuf, String> {
    let docs = dirs::document_dir().ok_or("Folder Documents tidak ditemukan")?;
    Ok(docs.join(ROOT_NAME))
}

fn app_data_dir() -> Result<PathBuf, String> {
    let data = dirs::data_dir().ok_or("Folder data aplikasi tidak ditemukan")?;
    Ok(data.join(APP_ID))
}

fn app_config_dir() -> Result<PathBuf, String> {
    let cfg = dirs::config_dir().ok_or("Folder konfigurasi aplikasi tidak ditemukan")?;
    Ok(cfg.join(APP_ID))
}

fn drafts_dir() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("projects"))
}

fn folders_config_path() -> Result<PathBuf, String> {
    Ok(app_config_dir()?.join("folders.json"))
}

fn cli_config_path() -> Result<PathBuf, String> {
    Ok(app_config_dir()?.join("cli.json"))
}

fn external_dirs() -> Vec<String> {
    let Ok(path) = folders_config_path() else {
        return Vec::new();
    };
    let Ok(bytes) = fs::read(path) else {
        return Vec::new();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_external(dirs: &[String]) -> Result<(), String> {
    let path = folders_config_path()?;
    let parent = path.parent().ok_or("Lokasi konfigurasi tidak valid")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_string(dirs).map_err(|e| e.to_string())?;
    fs::write(&tmp, body).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

fn allowed_dir(dir: &str) -> Result<PathBuf, String> {
    let trimmed = dir.trim();
    if trimmed.is_empty() {
        return Err("Folder proyek tidak valid".into());
    }
    let path = fs::canonicalize(trimmed).map_err(|_| "Folder proyek tidak ditemukan".to_string())?;
    if !path.is_dir() {
        return Err("Lokasi bukan folder".into());
    }
    let in_root = root_dir()
        .and_then(|r| fs::canonicalize(r).map_err(|e| e.to_string()))
        .map(|r| path.starts_with(&r) && path != r)
        .unwrap_or(false);
    let in_drafts = drafts_dir()
        .and_then(|d| fs::canonicalize(d).map_err(|e| e.to_string()))
        .map(|d| path.starts_with(&d) && path != d)
        .unwrap_or(false);
    let in_ext = external_dirs()
        .into_iter()
        .filter_map(|p| fs::canonicalize(p).ok())
        .any(|p| p == path);
    if in_root || in_drafts || in_ext {
        Ok(path)
    } else {
        Err("Akses folder di luar proyek tidak diizinkan".into())
    }
}

fn page_name(page: &str) -> Result<&str, String> {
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

fn validate_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    let valid = !trimmed.is_empty()
        && trimmed.len() <= 80
        && !trimmed.starts_with('.')
        && !trimmed.contains(['/', '\\', ':', '\0']);
    if valid {
        Ok(trimmed)
    } else {
        Err("Nama folder tidak valid".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Folder {
    name: String,
    dir: String,
    has_index: bool,
    external: bool,
}

fn folder_entry(path: &Path, external: bool) -> Folder {
    let name = path
        .file_name()
        .and_then(|v| v.to_str())
        .unwrap_or("Proyek")
        .to_string();
    Folder {
        name,
        dir: path.display().to_string(),
        has_index: path.join("index.html").is_file(),
        external,
    }
}

fn saved_claude_path() -> Option<String> {
    let bytes = fs::read(cli_config_path().ok()?).ok()?;
    let value: Value = serde_json::from_slice(&bytes).ok()?;
    value.get("path").and_then(Value::as_str).map(str::to_owned)
}

fn find_claude() -> Option<PathBuf> {
    if let Some(path) = saved_claude_path().map(PathBuf::from)
        && path.is_file()
    {
        return Some(path);
    }
    if let Some(path) = std::env::var_os("CLAUDE_BIN").map(PathBuf::from)
        && path.is_file()
    {
        return Some(path);
    }
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)?;
    [
        home.join(".local/bin/claude"),
        home.join(".local/bin/claude.exe"),
        PathBuf::from("/opt/homebrew/bin/claude"),
        PathBuf::from("/usr/local/bin/claude"),
        home.join("AppData/Roaming/npm/claude.cmd"),
    ]
    .into_iter()
    .find(|p| p.is_file())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeStatus {
    installed: bool,
    logged_in: bool,
    auth_method: Option<String>,
    email: Option<String>,
    org_name: Option<String>,
    subscription_type: Option<String>,
    binary_path: Option<String>,
}

impl ClaudeStatus {
    fn missing() -> Self {
        Self {
            installed: false,
            logged_in: false,
            auth_method: None,
            email: None,
            org_name: None,
            subscription_type: None,
            binary_path: None,
        }
    }
}

fn tail(text: &str) -> String {
    let mut start = text.len().saturating_sub(STDERR_TAIL_BYTES);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    text[start..].trim().to_owned()
}

fn safe_session(id: &str) -> Result<&str, String> {
    let valid = id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    if valid {
        Ok(id)
    } else {
        Err("ID sesi tidak valid".into())
    }
}

fn sanitize_name(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect()
}

// --- HTTP Handlers ---

async fn api_claude_status() -> Json<ClaudeStatus> {
    let Some(bin) = find_claude() else {
        return Json(ClaudeStatus::missing());
    };
    let binary_path = Some(bin.display().to_string());
    let Ok(output) = Command::new(&bin).args(["auth", "status"]).output() else {
        return Json(ClaudeStatus::missing());
    };
    let Ok(value) = serde_json::from_slice::<Value>(&output.stdout) else {
        return Json(ClaudeStatus {
            installed: true,
            binary_path,
            ..ClaudeStatus::missing()
        });
    };
    let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
    Json(ClaudeStatus {
        installed: true,
        binary_path,
        logged_in: value.get("loggedIn").and_then(Value::as_bool).unwrap_or(false),
        auth_method: text("authMethod"),
        email: text("email"),
        org_name: text("orgName"),
        subscription_type: text("subscriptionType"),
    })
}

#[derive(Deserialize)]
struct PathPayload {
    path: Option<String>,
}

async fn api_claude_set_path(Json(body): Json<PathPayload>) -> Result<Json<()>, (StatusCode, String)> {
    let config = cli_config_path().map_err(api_err)?;
    let dir = config.parent().ok_or_else(|| api_err("Lokasi konfigurasi tidak valid"))?;
    fs::create_dir_all(dir).map_err(|e| api_err(e.to_string()))?;
    let value = match body.path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) if PathBuf::from(p).is_file() => json!({ "path": p }),
        Some(_) => return Err(api_err("Berkas claude tidak ditemukan di path itu")),
        None => json!({}),
    };
    let temp = config.with_extension("json.tmp");
    fs::write(&temp, value.to_string()).map_err(|e| api_err(e.to_string()))?;
    fs::rename(&temp, &config).map_err(|e| api_err(e.to_string()))?;
    Ok(Json(()))
}

async fn api_claude_install() -> Result<Json<()>, (StatusCode, String)> {
    tokio::task::spawn_blocking(|| {
        let output = if cfg!(windows) {
            Command::new("powershell")
                .args(["-NoProfile", "-Command", "irm https://claude.ai/install.ps1 | iex"])
                .output()
        } else {
            Command::new("/bin/bash")
                .args(["-c", "curl -fsSL https://claude.ai/install.sh | bash"])
                .output()
        }
        .map_err(|e| e.to_string())?;
        if !output.status.success() {
            let stderr = tail(&String::from_utf8_lossy(&output.stderr));
            let stdout = tail(&String::from_utf8_lossy(&output.stdout));
            let msg = if stderr.is_empty() { stdout } else { stderr };
            return Err(if msg.is_empty() { "Pemasangan gagal tanpa pesan.".into() } else { msg });
        }
        find_claude()
            .map(|_| ())
            .ok_or_else(|| "Pemasangan selesai, tetapi Claude CLI tidak ditemukan.".to_string())
    })
    .await
    .map_err(|e| api_err(e.to_string()))?
    .map_err(api_err)?;
    Ok(Json(()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunRequest {
    run_id: String,
    project_dir: String,
    session_id: String,
    resume: bool,
    model: String,
    effort: Option<String>,
    permission: String,
    prompt: String,
}

#[derive(Deserialize)]
struct RunBody {
    request: RunRequest,
}

async fn api_agent_run(
    State(state): State<AppState>,
    Json(body): Json<RunBody>,
) -> Result<Json<()>, (StatusCode, String)> {
    let RunRequest {
        run_id,
        project_dir,
        session_id,
        resume,
        model,
        effort,
        permission,
        prompt,
    } = body.request;
    let bin = find_claude().ok_or_else(|| api_err("Claude CLI belum terpasang"))?;
    let session = safe_session(&session_id).map_err(api_err)?;
    let dir = allowed_dir(&project_dir).map_err(api_err)?;
    fs::create_dir_all(&dir).map_err(|e| api_err(e.to_string()))?;
    let model = MODEL_IDS
        .iter()
        .copied()
        .find(|id| *id == model)
        .ok_or_else(|| api_err("Model tidak dikenal"))?;
    let effort = match effort.as_deref() {
        None => None,
        Some(level) => Some(
            EFFORT_LEVELS
                .iter()
                .copied()
                .find(|item| *item == level)
                .ok_or_else(|| api_err("Tingkat effort tidak dikenal"))?,
        ),
    };
    let permission = PERMISSION_MODES
        .iter()
        .copied()
        .find(|m| *m == permission)
        .ok_or_else(|| api_err("Mode izin tidak dikenal"))?;

    let mut slot = state.agent_child.lock().map_err(|_| api_err("Status agen rusak"))?;
    if slot.is_some() {
        return Err(api_err("Agen masih berjalan"));
    }

    let mut command = Command::new(bin);
    command
        .current_dir(&dir)
        .arg("-p")
        .arg(&prompt)
        .args(["--output-format", "stream-json", "--verbose"])
        .args(["--model", model])
        .args(["--append-system-prompt", SYSTEM_PROMPT])
        .args(["--tools", TOOLS, "--permission-mode", permission])
        .args(["--setting-sources", "project", "--strict-mcp-config"])
        .args(["--max-turns", MAX_TURNS])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(level) = effort {
        command.args(["--effort", level]);
    }
    if resume {
        command.args(["--resume", session]);
    } else {
        command.args(["--session-id", session]);
    }

    let mut child = command.spawn().map_err(|e| api_err(e.to_string()))?;
    let stdout = child.stdout.take().ok_or_else(|| api_err("stdout agen tidak tersedia"))?;
    let mut stderr = child.stderr.take().ok_or_else(|| api_err("stderr agen tidak tersedia"))?;
    *slot = Some(child);
    drop(slot);

    let app = state.clone();
    thread::spawn(move || {
        let stderr_reader = thread::spawn(move || {
            let mut text = String::new();
            let _ = stderr.read_to_string(&mut text);
            text
        });
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(event) = serde_json::from_str::<Value>(&line) {
                app.emit("agent-event", json!({ "runId": run_id.as_str(), "event": event }));
            }
        }
        let stderr_text = stderr_reader.join().unwrap_or_default();
        let status = app
            .agent_child
            .lock()
            .ok()
            .and_then(|mut s| s.take())
            .map(|mut c| c.wait());
        let ok = matches!(status, Some(Ok(code)) if code.success());
        app.emit("agent-done", json!({ "runId": run_id.as_str(), "ok": ok, "stderr": tail(&stderr_text) }));
    });
    Ok(Json(()))
}

async fn api_agent_cancel(State(state): State<AppState>) -> Result<Json<()>, (StatusCode, String)> {
    let mut slot = state.agent_child.lock().map_err(|_| api_err("Status agen rusak"))?;
    if let Some(child) = slot.as_mut() {
        child.kill().map_err(|e| api_err(e.to_string()))?;
    }
    Ok(Json(()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HtmlBody {
    project_dir: String,
    page: String,
}

async fn api_project_html(Json(body): Json<HtmlBody>) -> Result<Json<Option<String>>, (StatusCode, String)> {
    let path = allowed_dir(&body.project_dir)
        .map_err(api_err)?
        .join(page_name(&body.page).map_err(api_err)?);
    if !path.is_file() {
        return Ok(Json(None));
    }
    let content = fs::read_to_string(path).map_err(|e| api_err(e.to_string()))?;
    Ok(Json(Some(content)))
}

#[derive(Deserialize)]
struct DirBody {
    dir: String,
}

async fn api_project_pages(Json(body): Json<DirBody>) -> Result<Json<Vec<String>>, (StatusCode, String)> {
    let path = allowed_dir(&body.dir).map_err(api_err)?;
    let mut pages = Vec::new();
    for entry in fs::read_dir(&path).map_err(|e| api_err(e.to_string()))? {
        let entry = entry.map_err(|e| api_err(e.to_string()))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.path().is_file() && name.ends_with(".html") && !name.starts_with('.') {
            pages.push(name);
        }
    }
    pages.sort_by_key(|name| (name != "index.html", name.to_lowercase()));
    Ok(Json(pages))
}

async fn api_watch_project(
    State(state): State<AppState>,
    Json(body): Json<DirBody>,
) -> Result<Json<()>, (StatusCode, String)> {
    let path = allowed_dir(&body.dir).map_err(api_err)?;
    let app = state.clone();
    let key = body.dir.clone();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
        let Ok(event) = result else { return };
        let relevant = event.paths.iter().any(|item| {
            item.extension()
                .and_then(|v| v.to_str())
                .map(|v| PREVIEW_EXTENSIONS.contains(&v))
                .unwrap_or(false)
        });
        if relevant {
            app.emit("project-changed", json!(key));
        }
    })
    .map_err(|e| api_err(e.to_string()))?;
    watcher.watch(&path, RecursiveMode::NonRecursive).map_err(|e| api_err(e.to_string()))?;
    *state.watcher.lock().map_err(|_| api_err("Status watcher rusak"))? = Some(watcher);
    Ok(Json(()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AttachBody {
    project_dir: String,
    name: String,
    data: Vec<u8>,
}

async fn api_project_attach(Json(body): Json<AttachBody>) -> Result<Json<String>, (StatusCode, String)> {
    const MAX_BYTES: usize = 20 * 1024 * 1024;
    if body.data.len() > MAX_BYTES {
        return Err(api_err("Berkas lebih dari 20 MB"));
    }
    let base = Path::new(&body.name)
        .file_name()
        .and_then(|v| v.to_str())
        .map(sanitize_name)
        .filter(|v| !v.is_empty())
        .ok_or_else(|| api_err("Nama berkas tidak valid"))?;
    let dir = allowed_dir(&body.project_dir).map_err(api_err)?;
    fs::create_dir_all(&dir).map_err(|e| api_err(e.to_string()))?;
    let mut candidate = base.clone();
    let mut index = 2;
    while dir.join(&candidate).exists() {
        candidate = format!("{index}-{base}");
        index += 1;
    }
    fs::write(dir.join(&candidate), body.data).map_err(|e| api_err(e.to_string()))?;
    Ok(Json(candidate))
}

async fn api_draft_create() -> Result<Json<String>, (StatusCode, String)> {
    let base = drafts_dir().map_err(api_err)?;
    fs::create_dir_all(&base).map_err(|e| api_err(e.to_string()))?;
    loop {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| api_err(e.to_string()))?
            .as_nanos();
        let dir = base.join(format!("proyek-{nanos:x}"));
        if !dir.exists() {
            fs::create_dir(&dir).map_err(|e| api_err(e.to_string()))?;
            return Ok(Json(dir.display().to_string()));
        }
    }
}

async fn api_folder_projects() -> Result<Json<Vec<Folder>>, (StatusCode, String)> {
    let root = root_dir().map_err(api_err)?;
    fs::create_dir_all(&root).map_err(|e| api_err(e.to_string()))?;
    let mut folders = Vec::new();
    for entry in fs::read_dir(&root).map_err(|e| api_err(e.to_string()))? {
        let entry = entry.map_err(|e| api_err(e.to_string()))?;
        let path = entry.path();
        let hidden = entry.file_name().to_string_lossy().starts_with('.');
        if path.is_dir() && !hidden {
            folders.push(folder_entry(&path, false));
        }
    }
    for dir in external_dirs() {
        if let Ok(path) = fs::canonicalize(&dir)
            && path.is_dir()
        {
            folders.push(folder_entry(&path, true));
        }
    }
    folders.sort_by_key(|f| f.name.to_lowercase());
    Ok(Json(folders))
}

#[derive(Deserialize)]
struct NameBody {
    name: String,
}

async fn api_folder_create(Json(body): Json<NameBody>) -> Result<Json<Folder>, (StatusCode, String)> {
    let name = validate_name(&body.name).map_err(api_err)?;
    let root = root_dir().map_err(api_err)?;
    fs::create_dir_all(&root).map_err(|e| api_err(e.to_string()))?;
    let dir = root.join(name);
    if dir.exists() {
        return Err(api_err("Nama folder sudah dipakai"));
    }
    fs::create_dir(&dir).map_err(|e| api_err(e.to_string()))?;
    Ok(Json(folder_entry(&dir, false)))
}

async fn api_folder_add(Json(body): Json<DirBody>) -> Result<Json<Folder>, (StatusCode, String)> {
    let path = fs::canonicalize(&body.dir).map_err(|_| api_err("Folder tidak ditemukan"))?;
    if !path.is_dir() {
        return Err(api_err("Pilih folder, bukan berkas"));
    }
    let display = path.display().to_string();
    let mut dirs = external_dirs();
    if !dirs.contains(&display) {
        dirs.push(display);
        save_external(&dirs).map_err(api_err)?;
    }
    Ok(Json(folder_entry(&path, true)))
}

#[derive(Deserialize)]
struct CloneBody {
    url: String,
    name: Option<String>,
}

async fn api_folder_clone(Json(body): Json<CloneBody>) -> Result<Json<Folder>, (StatusCode, String)> {
    let url = body.url;
    let scheme = url.starts_with("https://") || url.starts_with("ssh://") || url.starts_with("git@");
    if !scheme || url.contains(char::is_whitespace) || url.starts_with('-') {
        return Err(api_err("URL repo tidak valid. Pakai https://, ssh://, atau git@"));
    }
    let name = match body.name.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        Some(v) => v.to_owned(),
        None => url
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .map(|s| s.strip_suffix(".git").unwrap_or(s))
            .filter(|s| !s.is_empty())
            .ok_or_else(|| api_err("Tidak bisa membaca nama repo dari URL"))?
            .to_owned(),
    };
    let name = validate_name(&name).map_err(api_err)?.to_owned();
    let root = root_dir().map_err(api_err)?;
    let dest = root.join(&name);
    tokio::task::spawn_blocking(move || -> Result<Folder, String> {
        fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        if dest.exists() {
            return Err("Nama folder sudah dipakai".into());
        }
        let output = Command::new("git")
            .env("GIT_TERMINAL_PROMPT", "0")
            .arg("clone")
            .arg("--")
            .arg(&url)
            .arg(&dest)
            .output()
            .map_err(|_| "Git belum terpasang di mesin ini".to_string())?;
        if !output.status.success() {
            let _ = fs::remove_dir_all(&dest);
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
            return Err(if stderr.is_empty() { "Clone gagal".into() } else { stderr });
        }
        Ok(folder_entry(&dest, false))
    })
    .await
    .map_err(|e| api_err(e.to_string()))?
    .map_err(api_err)
    .map(Json)
}

async fn api_folder_forget(Json(body): Json<DirBody>) -> Result<Json<()>, (StatusCode, String)> {
    let path = fs::canonicalize(&body.dir).map_err(|_| api_err("Folder tidak ditemukan"))?;
    let display = path.display().to_string();
    let dirs: Vec<String> = external_dirs().into_iter().filter(|i| i != &display).collect();
    save_external(&dirs).map_err(api_err)?;
    Ok(Json(()))
}

async fn api_project_remove(Json(body): Json<DirBody>) -> Result<Json<()>, (StatusCode, String)> {
    let path = allowed_dir(&body.dir).map_err(api_err)?;
    let is_ext = external_dirs()
        .into_iter()
        .filter_map(|p| fs::canonicalize(p).ok())
        .any(|p| p == path);
    if is_ext {
        return Err(api_err("Folder ini ditambahkan dari luar. Lepas dari daftar, bukan dihapus."));
    }
    fs::remove_dir_all(&path).map_err(|e| api_err(e.to_string()))?;
    Ok(Json(()))
}

#[derive(Deserialize)]
struct RevealBody {
    dir: String,
    page: String,
}

async fn api_project_reveal(Json(body): Json<RevealBody>) -> Result<Json<()>, (StatusCode, String)> {
    let root = allowed_dir(&body.dir).map_err(api_err)?;
    let file = root.join(page_name(&body.page).map_err(api_err)?);
    if !file.is_file() {
        return Err(api_err("Berkas halaman tidak ditemukan"));
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg("-R").arg(&file).spawn().map_err(|e| api_err(e.to_string()))?;
        return Ok(Json(()));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = file;
        Err(api_err("Tampilkan di Finder hanya tersedia di macOS"))
    }
}

async fn api_project_page_create(Json(body): Json<DirBody>) -> Result<Json<String>, (StatusCode, String)> {
    let dir = body.dir;
    tokio::task::spawn_blocking(move || -> Result<String, String> {
        let root = allowed_dir(&dir)?;
        let mut index = 1;
        let name = loop {
            let candidate = format!("halaman-{index}.html");
            if !root.join(&candidate).exists() {
                break candidate;
            }
            index += 1;
        };
        let body = "<!doctype html>\n<html lang=\"id\">\n<head>\n  <meta charset=\"UTF-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n  <title>Halaman baru</title>\n</head>\n<body>\n</body>\n</html>\n";
        fs::write(root.join(&name), body).map_err(|e| e.to_string())?;
        Ok(name)
    })
    .await
    .map_err(|e| api_err(e.to_string()))?
    .map_err(api_err)
    .map(Json)
}

#[derive(Deserialize)]
struct PagesDeleteBody {
    dir: String,
    files: Vec<String>,
}

async fn api_project_pages_delete(Json(body): Json<PagesDeleteBody>) -> Result<Json<()>, (StatusCode, String)> {
    let dir = body.dir;
    let files = body.files;
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let root = allowed_dir(&dir)?;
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
                fs::create_dir_all(&trash_dir).map_err(|e| e.to_string())?;
                let mut dest = trash_dir.join(clean);
                if dest.exists() {
                    let ts = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_secs())
                        .unwrap_or(0);
                    dest = trash_dir.join(format!("{ts}-{clean}"));
                }
                fs::rename(&target, &dest).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| api_err(e.to_string()))?
    .map_err(api_err)
    .map(Json)
}

#[derive(Deserialize)]
struct ProxyBody {
    url: String,
}

async fn api_proxy_url(
    State(state): State<AppState>,
    Json(body): Json<ProxyBody>,
) -> Result<Json<String>, (StatusCode, String)> {
    let resolved = proxy::resolve_proxy_url(&state.proxy, &body.url)
        .await
        .map_err(api_err)?;
    Ok(Json(resolved))
}

async fn api_pick_folder() -> Result<Json<Option<String>>, (StatusCode, String)> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .pick_folder()
            .map(|p| p.display().to_string())
    })
    .await
    .map_err(|e| api_err(e.to_string()))?;
    Ok(Json(picked))
}

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws(socket, state))
}

async fn handle_ws(mut socket: WebSocket, state: AppState) {
    let mut rx = state.events.subscribe();
    while let Ok(msg) = rx.recv().await {
        if socket.send(Message::Text(msg.into())).await.is_err() {
            break;
        }
    }
}

fn mime_for(path: &str) -> &'static str {
    if path.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if path.ends_with(".js") {
        "application/javascript; charset=utf-8"
    } else if path.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if path.ends_with(".svg") {
        "image/svg+xml"
    } else if path.ends_with(".png") {
        "image/png"
    } else if path.ends_with(".json") {
        "application/json"
    } else {
        "application/octet-stream"
    }
}

async fn static_handler(uri: Uri) -> Response {
    let raw = uri.path().trim_start_matches('/');
    let path = if raw.is_empty() { "index.html" } else { raw };
    if let Some(file) = Assets::get(path).or_else(|| Assets::get("index.html")) {
        return (
            [(header::CONTENT_TYPE, mime_for(path))],
            file.data.into_owned(),
        )
            .into_response();
    }
    (StatusCode::NOT_FOUND, "Not Found").into_response()
}

fn open_chromium_app(url: &str) {
    #[cfg(target_os = "macos")]
    {
        let app_arg = format!("--app={url}");
        let chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
        let arc = "/Applications/Arc.app";
        let edge = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
        if Path::new(chrome).is_file() {
            let _ = Command::new(chrome).arg(&app_arg).spawn();
            return;
        }
        if Path::new(edge).is_file() {
            let _ = Command::new(edge).arg(&app_arg).spawn();
            return;
        }
        if Path::new(arc).exists() {
            let _ = Command::new("open").args(["-a", "Arc", url]).spawn();
            return;
        }
        let _ = Command::new("open").arg(url).spawn();
    }
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("cmd").args(["/C", "start", "", url]).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut port: u16 = std::env::var("KANVAS_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(4005);
    let mut should_open = false;

    let mut i = 1;
    while i < args.len() {
        if args[i] == "--port" && i + 1 < args.len() {
            if let Ok(p) = args[i + 1].parse() {
                port = p;
            }
            i += 2;
        } else if args[i] == "--open" {
            should_open = true;
            i += 1;
        } else {
            i += 1;
        }
    }

    let state = AppState::new();
    let app = Router::new()
        .route("/api/claude_status", get(api_claude_status))
        .route("/api/claude_set_path", post(api_claude_set_path))
        .route("/api/claude_install", post(api_claude_install))
        .route("/api/agent_run", post(api_agent_run))
        .route("/api/agent_cancel", post(api_agent_cancel))
        .route("/api/project_html", post(api_project_html))
        .route("/api/project_pages", post(api_project_pages))
        .route("/api/watch_project", post(api_watch_project))
        .route("/api/project_attach", post(api_project_attach))
        .route("/api/draft_create", post(api_draft_create))
        .route("/api/folder_projects", get(api_folder_projects))
        .route("/api/folder_create", post(api_folder_create))
        .route("/api/folder_add", post(api_folder_add))
        .route("/api/folder_clone", post(api_folder_clone))
        .route("/api/folder_forget", post(api_folder_forget))
        .route("/api/project_remove", post(api_project_remove))
        .route("/api/project_reveal", post(api_project_reveal))
        .route("/api/project_page_create", post(api_project_page_create))
        .route("/api/project_pages_delete", post(api_project_pages_delete))
        .route("/api/proxy_url", post(api_proxy_url))
        .route("/api/pick_folder", post(api_pick_folder))
        .route("/ws", get(ws_handler))
        .fallback(static_handler)
        .with_state(state);

    let addr = format!("127.0.0.1:{port}");
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("Gagal bind kanvas-server");
    let url = format!("http://{addr}");
    eprintln!("Kanvas Desain server berjalan di {url}");
    if should_open {
        open_chromium_app(&url);
    }
    axum::serve(listener, app).await.expect("Server berhenti");
}
