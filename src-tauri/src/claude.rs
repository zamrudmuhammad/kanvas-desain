use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;

use crate::workspace;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};

const SYSTEM_PROMPT: &str = include_str!("system_prompt.md");
const SYSTEM_PROMPT_REPO: &str = include_str!("system_prompt_repo.md");
/// The locked design system of a project: the spec agents must follow, and the same tokens as plain CSS.
const DESIGN_FILE: &str = "DESIGN.md";
const TOKENS_FILE: &str = "design-tokens.css";
const DESIGN_PROMPT_CHARS: usize = 24_000;
const TOOLS: &str = "Read,Write,Edit,Glob,Grep";
const TOOLS_REPO: &str = "Read,Write,Edit,Glob,Grep,Bash";
const MAX_TURNS: &str = "12";
const MAX_TURNS_REPO: &str = "35";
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

#[derive(Default)]
pub struct AgentState {
    child: Mutex<Option<Child>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStatus {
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

fn find_claude(app: &AppHandle) -> Option<PathBuf> {
    if let Some(path) = saved_claude_path(app).map(PathBuf::from)
        && path.is_file()
    {
        return Some(path);
    }
    if let Some(path) = std::env::var_os("CLAUDE_BIN").map(PathBuf::from)
        && path.is_file()
    {
        return Some(path);
    }
    // GUI apps do not inherit the shell PATH on macOS, so probe the install locations directly.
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
    .find(|path| path.is_file())
}

fn cli_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    Ok(root.join("cli.json"))
}

fn saved_claude_path(app: &AppHandle) -> Option<String> {
    let bytes = fs::read(cli_config_path(app).ok()?).ok()?;
    let value: Value = serde_json::from_slice(&bytes).ok()?;
    value.get("path").and_then(Value::as_str).map(str::to_owned)
}

fn safe_session(id: &str) -> Result<&str, String> {
    let valid = id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    if valid {
        Ok(id)
    } else {
        Err("ID sesi tidak valid".into())
    }
}

fn tail(text: &str) -> String {
    let mut start = text.len().saturating_sub(STDERR_TAIL_BYTES);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    text[start..].trim().to_owned()
}

#[tauri::command]
pub fn claude_status(app: AppHandle) -> ClaudeStatus {
    let Some(bin) = find_claude(&app) else {
        return ClaudeStatus::missing();
    };
    let binary_path = Some(bin.display().to_string());
    let Ok(output) = Command::new(&bin).args(["auth", "status"]).output() else {
        return ClaudeStatus::missing();
    };
    let Ok(value) = serde_json::from_slice::<Value>(&output.stdout) else {
        return ClaudeStatus {
            installed: true,
            binary_path,
            ..ClaudeStatus::missing()
        };
    };
    let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
    ClaudeStatus {
        installed: true,
        binary_path,
        logged_in: value
            .get("loggedIn")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        auth_method: text("authMethod"),
        email: text("email"),
        org_name: text("orgName"),
        subscription_type: text("subscriptionType"),
    }
}

#[tauri::command]
pub fn claude_set_path(app: AppHandle, path: Option<String>) -> Result<(), String> {
    let config = cli_config_path(&app)?;
    let dir = config.parent().ok_or("Lokasi konfigurasi tidak valid")?;
    fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let value = match path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) if PathBuf::from(p).is_file() => json!({ "path": p }),
        Some(_) => return Err("Berkas claude tidak ditemukan di path itu".into()),
        None => json!({}),
    };
    let temp = config.with_extension("json.tmp");
    fs::write(&temp, value.to_string()).map_err(|error| error.to_string())?;
    fs::rename(&temp, &config).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn claude_install(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || install_claude(&app))
        .await
        .map_err(|error| error.to_string())?
}

fn install_claude(app: &AppHandle) -> Result<(), String> {
    let output = if cfg!(windows) {
        Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "irm https://claude.ai/install.ps1 | iex",
            ])
            .output()
    } else {
        Command::new("/bin/bash")
            .args(["-c", "curl -fsSL https://claude.ai/install.sh | bash"])
            .output()
    }
    .map_err(|error| error.to_string())?;
    if !output.status.success() {
        let stderr = tail(&String::from_utf8_lossy(&output.stderr));
        let stdout = tail(&String::from_utf8_lossy(&output.stdout));
        let message = if stderr.is_empty() { stdout } else { stderr };
        return Err(if message.is_empty() {
            "Pemasangan gagal tanpa pesan.".into()
        } else {
            message
        });
    }
    find_claude(app).map(|_| ()).ok_or_else(|| {
        "Pemasangan selesai, tetapi Claude CLI tidak ditemukan di lokasi default.".into()
    })
}

/// One agent run. The frontend sends these fields as a single `request` object.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    run_id: String,
    project_dir: String,
    session_id: String,
    resume: bool,
    model: String,
    effort: Option<String>,
    permission: String,
    prompt: String,
    scope: Option<String>,
}

#[tauri::command]
pub fn agent_run(
    app: AppHandle,
    state: State<'_, AgentState>,
    mcp: State<'_, crate::mcp::McpState>,
    request: RunRequest,
) -> Result<(), String> {
    let RunRequest {
        run_id,
        project_dir,
        session_id,
        resume,
        model,
        effort,
        permission,
        prompt,
        scope,
    } = request;
    let is_repo_scope = scope.as_deref() == Some("repo");
    let bin = find_claude(&app).ok_or("Claude CLI belum terpasang")?;
    let session = safe_session(&session_id)?;
    let dir = workspace::allowed_dir(&app, &project_dir)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let model = MODEL_IDS
        .iter()
        .copied()
        .find(|id| *id == model)
        .ok_or("Model tidak dikenal")?;
    let effort = match effort.as_deref() {
        None => None,
        Some(level) => Some(
            EFFORT_LEVELS
                .iter()
                .copied()
                .find(|item| *item == level)
                .ok_or("Tingkat effort tidak dikenal")?,
        ),
    };
    let permission = PERMISSION_MODES
        .iter()
        .copied()
        .find(|mode| *mode == permission)
        .ok_or("Mode izin tidak dikenal")?;

    let mut slot = state
        .child
        .lock()
        .map_err(|_| "Status agen rusak".to_string())?;
    if slot.is_some() {
        return Err("Agen masih berjalan".into());
    }

    let mcp_port = mcp.ensure_started(&app)?;
    let mcp_config = json!({
        "mcpServers": {
            "kanvas": {
                "type": "http",
                "url": format!("http://127.0.0.1:{mcp_port}/mcp"),
                "headers": {
                    "x-kanvas-dir": dir.to_string_lossy()
                }
            }
        }
    })
    .to_string();
    let allowed_mcp = if permission == "plan" {
        "mcp__kanvas__canvas_list_frames,mcp__kanvas__canvas_get_frame,mcp__kanvas__page_check"
    } else {
        "mcp__kanvas__*"
    };

    let active_tools = if is_repo_scope { TOOLS_REPO } else { TOOLS };
    let active_turns = if is_repo_scope { MAX_TURNS_REPO } else { MAX_TURNS };
    let active_prompt = if is_repo_scope {
        SYSTEM_PROMPT_REPO.to_string()
    } else {
        system_prompt_for(&dir)
    };

    // Project-only settings and strict MCP keep the user's global hooks and servers out of the app's agent.
    let mut command = Command::new(bin);
    command
        .current_dir(&dir)
        .arg("-p")
        .arg(&prompt)
        .args([
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
        ])
        .args(["--model", model])
        .args(["--append-system-prompt", &active_prompt])
        .args(["--tools", active_tools, "--permission-mode", permission])
        .args(["--allowedTools", allowed_mcp])
        .args(["--setting-sources", "project", "--strict-mcp-config"])
        .args(["--mcp-config", &mcp_config])
        .args(["--max-turns", active_turns])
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

    let mut child = command.spawn().map_err(|error| error.to_string())?;
    let stdout = child.stdout.take().ok_or("stdout agen tidak tersedia")?;
    let mut stderr = child.stderr.take().ok_or("stderr agen tidak tersedia")?;
    *slot = Some(child);
    drop(slot);

    let app_for_thread = app.clone();
    thread::spawn(move || {
        let stderr_reader = thread::spawn(move || {
            let mut text = String::new();
            let _ = stderr.read_to_string(&mut text);
            text
        });
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(event) = serde_json::from_str::<Value>(&line) {
                let _ = app_for_thread.emit(
                    "agent-event",
                    json!({ "runId": run_id.as_str(), "event": event }),
                );
            }
        }
        let stderr_text = stderr_reader.join().unwrap_or_default();
        let status = app_for_thread
            .state::<AgentState>()
            .child
            .lock()
            .ok()
            .and_then(|mut slot| slot.take())
            .map(|mut child| child.wait());
        let ok = matches!(status, Some(Ok(code)) if code.success());
        let _ = app_for_thread.emit(
            "agent-done",
            json!({ "runId": run_id.as_str(), "ok": ok, "stderr": tail(&stderr_text) }),
        );
    });
    Ok(())
}

#[tauri::command]
pub fn agent_cancel(state: State<'_, AgentState>) -> Result<(), String> {
    let mut slot = state
        .child
        .lock()
        .map_err(|_| "Status agen rusak".to_string())?;
    if let Some(child) = slot.as_mut() {
        child.kill().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn design_scene_read(
    app: AppHandle,
    project_dir: String,
) -> Result<Option<String>, String> {
    let path = workspace::allowed_dir(&app, &project_dir)?.join("kanvas.design.json");
    if !path.is_file() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn design_scene_write(
    app: AppHandle,
    project_dir: String,
    json: String,
) -> Result<(), String> {
    let path = workspace::allowed_dir(&app, &project_dir)?.join("kanvas.design.json");
    fs::write(path, json).map_err(|error| error.to_string())
}

/// The base prompt, plus the project's `DESIGN.md` when one has been locked in, so the agent
/// follows it without having to remember to open the file.
/// Lightweight one-shot prompt using the active Claude CLI binary & chosen model (e.g. AI commit message).
pub(crate) fn run_one_shot(app: &AppHandle, cwd: &Path, prompt: &str, model: Option<&str>) -> Result<String, String> {
    let bin = find_claude(app).ok_or("Claude CLI belum terpasang")?;
    let chosen_model = model
        .and_then(|m| MODEL_IDS.iter().copied().find(|id| *id == m))
        .unwrap_or("claude-haiku-5-5");
    let output = Command::new(bin)
        .current_dir(cwd)
        .arg("-p")
        .arg(prompt)
        .args(["--model", chosen_model, "--max-turns", "1", "--tools", ""])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Gagal menjalankan Claude: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Gagal membuat ringkasan dengan AI".into()
        } else {
            stderr
        });
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok(text.lines().next().unwrap_or("").trim().to_string())
}

fn system_prompt_for(dir: &Path) -> String {
    match fs::read_to_string(dir.join(DESIGN_FILE)) {
        Ok(design) if !design.trim().is_empty() => {
            let design: String = design.chars().take(DESIGN_PROMPT_CHARS).collect();
            format!(
                "{SYSTEM_PROMPT}\n\n# Design system proyek (WAJIB DIPATUHI)\n\nIsi `{DESIGN_FILE}` di bawah adalah acuan tetap untuk semua UI di proyek ini. Patuhi aturan, token, dan komponennya persis. Jangan menambah warna, font, radius, atau spasi di luar token.\n\n{design}"
            )
        }
        _ => SYSTEM_PROMPT.to_string(),
    }
}

/// Read the locked design system of a project, if there is one.
#[tauri::command]
pub fn project_design_read(app: AppHandle, project_dir: String) -> Result<Option<String>, String> {
    let path = workspace::allowed_dir(&app, &project_dir)?.join(DESIGN_FILE);
    if !path.is_file() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|error| error.to_string())
}

/// Lock the design system into the project: the spec for agents and the tokens as CSS.
#[tauri::command]
pub fn project_design_write(
    app: AppHandle,
    project_dir: String,
    markdown: String,
    css: String,
) -> Result<(), String> {
    let dir = workspace::allowed_dir(&app, &project_dir)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    fs::write(dir.join(DESIGN_FILE), markdown).map_err(|error| error.to_string())?;
    fs::write(dir.join(TOKENS_FILE), css).map_err(|error| error.to_string())
}

const NOTES_FILE: &str = "canvas.notes.json";

#[tauri::command]
pub fn project_notes_read(app: AppHandle, project_dir: String) -> Result<Option<String>, String> {
    let path = workspace::allowed_dir(&app, &project_dir)?.join(NOTES_FILE);
    if !path.is_file() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn project_notes_write(
    app: AppHandle,
    project_dir: String,
    json: String,
) -> Result<(), String> {
    let dir = workspace::allowed_dir(&app, &project_dir)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    fs::write(dir.join(NOTES_FILE), json).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn project_html(
    app: AppHandle,
    project_dir: String,
    page: String,
) -> Result<Option<String>, String> {
    let path = workspace::allowed_dir(&app, &project_dir)?.join(workspace::page_name(&page)?);
    if !path.is_file() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn project_write_html(
    app: AppHandle,
    project_dir: String,
    page: String,
    html: String,
) -> Result<(), String> {
    let path = workspace::allowed_dir(&app, &project_dir)?.join(workspace::page_name(&page)?);
    fs::write(path, html).map_err(|error| error.to_string())
}

/// For each path (relative to the project folder) that a page refers to: its size and time of last change, or an empty string when
/// there is no such file. A page's cached picture is named after these too, so a stylesheet or an image that changed on disk
/// makes the page be photographed again although its html did not change.
#[tauri::command]
pub fn project_asset_stamps(
    app: AppHandle,
    project_dir: String,
    paths: Vec<String>,
) -> Result<Vec<String>, String> {
    let root = workspace::allowed_dir(&app, &project_dir)?;
    Ok(paths
        .into_iter()
        .take(200)
        .map(|relative| {
            let clean = relative.trim_start_matches('/');
            let escapes = Path::new(clean)
                .components()
                .any(|part| !matches!(part, std::path::Component::Normal(_)));
            if clean.is_empty() || escapes {
                return String::new();
            }
            fs::metadata(root.join(clean))
                .ok()
                .filter(|meta| meta.is_file())
                .map(|meta| {
                    let seconds = meta
                        .modified()
                        .ok()
                        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                        .map_or(0, |span| span.as_millis());
                    format!("{}.{}", meta.len(), seconds)
                })
                .unwrap_or_default()
        })
        .collect())
}

/// A request header carrying text the page chose (percent-encoded on the way in).
fn header_text(request: &tauri::ipc::Request<'_>, name: &str) -> String {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(|value| {
            let bytes = value.as_bytes();
            let mut out = Vec::with_capacity(bytes.len());
            let mut i = 0;
            while i < bytes.len() {
                if bytes[i] == b'%' && i + 2 < bytes.len() + 0 {
                    if let Ok(byte) = u8::from_str_radix(&value[i + 1..i + 3], 16) {
                        out.push(byte);
                        i += 3;
                        continue;
                    }
                }
                out.push(bytes[i]);
                i += 1;
            }
            String::from_utf8_lossy(&out).to_string()
        })
        .unwrap_or_default()
}

/// A folder inside the project, as the agent and the user name it (`assets/moon-app`): only plain names, at most four deep.
fn asset_folder(raw: &str) -> Result<std::path::PathBuf, String> {
    let mut folder = std::path::PathBuf::new();
    for part in raw.split(['/', '\\']).filter(|part| !part.trim().is_empty()) {
        let clean = sanitize_name(part.trim()).trim_matches('.').to_string();
        if clean.is_empty() {
            return Err("Nama folder tidak valid".into());
        }
        folder.push(clean);
    }
    if folder.as_os_str().is_empty() || folder.components().count() > 4 {
        return Err("Nama folder tidak valid".into());
    }
    Ok(folder)
}

/// Saves an uploaded asset (the body) under `<project>/<folder>/<role>/<name>`, so what a design uses is kept in one tidy place per
/// design. The name is made safe and never overwrites; the path relative to the project is returned, which is how pages refer to it.
#[tauri::command]
pub fn project_asset_save(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    const MAX_BYTES: usize = 25 * 1024 * 1024;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("expected raw bytes".into()) };
    if bytes.len() > MAX_BYTES {
        return Err("Berkas lebih dari 25 MB".into());
    }
    let project_dir = header_text(&request, "x-project");
    let folder = asset_folder(&header_text(&request, "x-folder"))?;
    let role = header_text(&request, "x-role");
    let name = header_text(&request, "x-name");
    let base = Path::new(&name)
        .file_name()
        .and_then(|value| value.to_str())
        .map(sanitize_name)
        .filter(|value| !value.is_empty() && !value.starts_with('.'))
        .ok_or("Nama berkas tidak valid")?;
    let mut relative = folder;
    let role_clean = sanitize_name(role.trim()).trim_matches('.').to_lowercase();
    if !role_clean.is_empty() {
        relative.push(role_clean);
    }
    let root = workspace::allowed_dir(&app, &project_dir)?;
    let dir = root.join(&relative);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let mut candidate = base.clone();
    let mut index = 2;
    while dir.join(&candidate).exists() {
        candidate = format!("{index}-{base}");
        index += 1;
    }
    fs::write(dir.join(&candidate), bytes).map_err(|error| error.to_string())?;
    Ok(relative.join(candidate).to_string_lossy().replace('\\', "/"))
}

/// The bytes of a file inside the project (an image a page refers to), so a page can be drawn with it. Empty when there is none.
#[tauri::command]
pub fn project_asset_read(app: AppHandle, project_dir: String, path: String) -> Result<tauri::ipc::Response, String> {
    const MAX_BYTES: u64 = 25 * 1024 * 1024;
    let root = workspace::allowed_dir(&app, &project_dir)?;
    let clean = path.trim_start_matches('/');
    let escapes = Path::new(clean).components().any(|part| !matches!(part, std::path::Component::Normal(_)));
    if clean.is_empty() || escapes {
        return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
    }
    let file = root.join(clean);
    match fs::metadata(&file) {
        Ok(meta) if meta.is_file() && meta.len() <= MAX_BYTES => Ok(tauri::ipc::Response::new(fs::read(file).map_err(|error| error.to_string())?)),
        _ => Ok(tauri::ipc::Response::new(Vec::<u8>::new())),
    }
}

#[tauri::command]
pub fn project_attach(
    app: AppHandle,
    project_dir: String,
    name: String,
    data: Vec<u8>,
) -> Result<String, String> {
    const MAX_BYTES: usize = 20 * 1024 * 1024;
    if data.len() > MAX_BYTES {
        return Err("Berkas lebih dari 20 MB".into());
    }
    let base = Path::new(&name)
        .file_name()
        .and_then(|value| value.to_str())
        .map(sanitize_name)
        .filter(|value| !value.is_empty())
        .ok_or("Nama berkas tidak valid")?;
    let dir = workspace::allowed_dir(&app, &project_dir)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let mut candidate = base.clone();
    let mut index = 2;
    while dir.join(&candidate).exists() {
        candidate = format!("{index}-{base}");
        index += 1;
    }
    fs::write(dir.join(&candidate), data).map_err(|error| error.to_string())?;
    Ok(candidate)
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

#[cfg(test)]
mod asset_tests {
    use super::*;

    #[test]
    fn folders_are_plain_and_short() {
        assert_eq!(asset_folder("assets/moon-app").unwrap(), std::path::PathBuf::from("assets/moon-app"));
        assert_eq!(asset_folder("/assets//moon app/").unwrap(), std::path::PathBuf::from("assets/moon_app"));
        assert!(asset_folder("../secret").is_err());
        assert!(asset_folder("a/b/c/d/e").is_err());
        assert!(asset_folder("").is_err());
    }
}
