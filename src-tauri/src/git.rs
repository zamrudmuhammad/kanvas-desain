use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::AppHandle;

use crate::claude;
use crate::workspace;

const LOCAL_TIMEOUT: Duration = Duration::from_secs(8);
const NETWORK_TIMEOUT: Duration = Duration::from_secs(45);
const MAX_STATUS_FILES: usize = 500;
const MAX_DIFF_BYTES: usize = 250 * 1024;
const MAX_UNTRACKED_PREVIEW_BYTES: usize = 64 * 1024;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub path: String,
    pub status: String,
    pub staged: bool,
    pub unstaged: bool,
    pub additions: usize,
    pub deletions: usize,
    pub conflict: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitPrInfo {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub state: String,
    pub is_draft: bool,
    pub base_ref: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitInfo {
    pub is_repo: bool,
    pub root: String,
    pub branch: String,
    pub detached: bool,
    pub unborn: bool,
    pub branches: Vec<String>,
    pub ahead: usize,
    pub behind: usize,
    pub remote_url: Option<String>,
    pub github_url: Option<String>,
    pub has_conflicts: bool,
    pub concepts_ignored: bool,
    pub gh_available: bool,
    pub active_pr: Option<GitPrInfo>,
    pub files: Vec<GitFileChange>,
    pub total_additions: usize,
    pub total_deletions: usize,
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffResult {
    pub path: String,
    pub diff: String,
    pub omitted_reason: Option<String>,
}

fn run_cmd(cwd: &Path, program: &str, args: &[&str], timeout: Duration) -> Result<std::process::Output, String> {
    let mut cmd = Command::new(program);
    cmd.current_dir(cwd)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|err| format!("Gagal menjalankan {program}: {err}"))?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => {
                return child
                    .wait_with_output()
                    .map_err(|err| format!("Gagal membaca output {program}: {err}"));
            }
            Ok(None) => {
                if started.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "{program} timeout setelah {} detik (cek koneksi atau kredensial SSH/HTTPS)",
                        timeout.as_secs()
                    ));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(err) => {
                let _ = child.kill();
                return Err(format!("Error menunggu {program}: {err}"));
            }
        }
    }
}

fn run_git(cwd: &Path, args: &[&str], timeout: Duration) -> Result<String, String> {
    let output = run_cmd(cwd, "git", args, timeout)?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    if output.status.success() {
        Ok(stdout)
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if stderr.is_empty() {
            stdout.trim().to_string()
        } else {
            stderr
        })
    }
}

fn repo_root(path: &Path) -> Option<PathBuf> {
    if !path.exists() {
        return None;
    }
    let out = run_git(path, &["rev-parse", "--show-toplevel"], LOCAL_TIMEOUT).ok()?;
    let trimmed = out.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    }
}

pub fn remote_to_github_url(remote: &str) -> Option<String> {
    let trimmed = remote.trim().trim_end_matches(".git");
    if let Some(rest) = trimmed.strip_prefix("git@github.com:") {
        return Some(format!("https://github.com/{rest}"));
    }
    if let Some(rest) = trimmed.strip_prefix("ssh://git@github.com/") {
        return Some(format!("https://github.com/{rest}"));
    }
    if trimmed.starts_with("https://github.com/") || trimmed.starts_with("http://github.com/") {
        return Some(trimmed.replace("http://", "https://"));
    }
    None
}

fn is_lock_or_heavy_file(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with("package-lock.json")
        || lower.ends_with("cargo.lock")
        || lower.ends_with("pnpm-lock.yaml")
        || lower.ends_with("yarn.lock")
        || lower.ends_with(".min.js")
        || lower.ends_with(".min.css")
}

fn parse_numstat(raw: &str, counts: &mut HashMap<String, (usize, usize)>) {
    for line in raw.lines() {
        let mut parts = line.splitn(3, '\t');
        let Some(add_s) = parts.next() else { continue };
        let Some(del_s) = parts.next() else { continue };
        let Some(path) = parts.next() else { continue };
        let add = add_s.parse::<usize>().unwrap_or(0);
        let del = del_s.parse::<usize>().unwrap_or(0);
        let entry = counts.entry(path.to_string()).or_insert((0, 0));
        entry.0 += add;
        entry.1 += del;
    }
}

fn parse_porcelain_z(raw: &str, stats: &HashMap<String, (usize, usize)>) -> (Vec<GitFileChange>, bool, bool) {
    let mut files = Vec::new();
    let mut has_conflicts = false;
    let mut truncated = false;
    let mut entries = raw.split('\0').filter(|item| !item.is_empty());

    while let Some(entry) = entries.next() {
        if entry.len() < 4 {
            continue;
        }
        let bytes = entry.as_bytes();
        let x = bytes[0] as char;
        let y = bytes[1] as char;
        let mut path = entry[3..].to_string();
        if x == 'R' || x == 'C' || y == 'R' || y == 'C' {
            if let Some(orig) = entries.next() {
                if path.is_empty() {
                    path = orig.to_string();
                }
            }
        }
        let conflict = x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D');
        if conflict {
            has_conflicts = true;
        }
        let status = if conflict {
            "U".to_string()
        } else if x == '?' && y == '?' {
            "?".to_string()
        } else if x == 'A' || y == 'A' {
            "A".to_string()
        } else if x == 'D' || y == 'D' {
            "D".to_string()
        } else if x == 'R' || y == 'R' {
            "R".to_string()
        } else {
            "M".to_string()
        };
        let staged = x != ' ' && x != '?';
        let unstaged = y != ' ';
        let (additions, deletions) = stats.get(&path).copied().unwrap_or((0, 0));
        if files.len() < MAX_STATUS_FILES {
            files.push(GitFileChange {
                path,
                status,
                staged,
                unstaged,
                additions,
                deletions,
                conflict,
            });
        } else {
            truncated = true;
        }
    }

    (files, has_conflicts, truncated)
}

static GH_AVAILABLE_CACHE: OnceLock<bool> = OnceLock::new();
static PR_CACHE: OnceLock<Mutex<HashMap<(PathBuf, String), (Instant, Option<GitPrInfo>)>>> = OnceLock::new();
const PR_CACHE_TTL: Duration = Duration::from_secs(45);

fn check_gh_available(cwd: &Path) -> bool {
    *GH_AVAILABLE_CACHE.get_or_init(|| {
        run_cmd(cwd, "gh", &["--version"], Duration::from_secs(2))
            .map(|o| o.status.success())
            .unwrap_or(false)
    })
}

fn fetch_active_pr_cached(cwd: &Path, branch: &str) -> Option<GitPrInfo> {
    let cache = PR_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let key = (cwd.to_path_buf(), branch.to_string());
    if let Ok(guard) = cache.lock()
        && let Some((at, pr)) = guard.get(&key)
        && at.elapsed() < PR_CACHE_TTL
    {
        return pr.clone();
    }
    let pr = fetch_active_pr(cwd);
    if let Ok(mut guard) = cache.lock() {
        guard.insert(key, (Instant::now(), pr.clone()));
    }
    pr
}

fn fetch_active_pr(cwd: &Path) -> Option<GitPrInfo> {
    let out = run_cmd(
        cwd,
        "gh",
        &[
            "pr",
            "view",
            "--json",
            "number,title,url,state,isDraft,baseRefName",
        ],
        Duration::from_secs(4),
    )
    .ok()?;
    if !out.status.success() {
        return None;
    }
    let val: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    Some(GitPrInfo {
        number: val.get("number")?.as_u64()?,
        title: val.get("title")?.as_str()?.to_string(),
        url: val.get("url")?.as_str()?.to_string(),
        state: val.get("state")?.as_str()?.to_string(),
        is_draft: val.get("isDraft").and_then(|v| v.as_bool()).unwrap_or(false),
        base_ref: val
            .get("baseRefName")
            .and_then(|v| v.as_str())
            .unwrap_or("main")
            .to_string(),
    })
}

fn collect_git_info(root: &Path) -> Result<GitInfo, String> {
    let has_head = run_git(root, &["rev-parse", "--verify", "HEAD"], LOCAL_TIMEOUT).is_ok();
    let unborn = !has_head;
    let sym = run_git(root, &["symbolic-ref", "--short", "HEAD"], LOCAL_TIMEOUT).ok();
    let (branch, detached) = if let Some(name) = sym {
        (name.trim().to_string(), false)
    } else if has_head {
        let sha = run_git(root, &["rev-parse", "--short", "HEAD"], LOCAL_TIMEOUT)
            .unwrap_or_else(|_| "HEAD".into());
        (format!("detached @ {}", sha.trim()), true)
    } else {
        ("main".to_string(), false)
    };

    let branches_raw = run_git(
        root,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
        LOCAL_TIMEOUT,
    )
    .unwrap_or_default();
    let branches: Vec<String> = branches_raw
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();

    let remote_url = run_git(root, &["config", "--get", "remote.origin.url"], LOCAL_TIMEOUT)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let github_url = remote_url.as_deref().and_then(remote_to_github_url);

    let (ahead, behind) = if has_head && !detached {
        let counts = run_git(
            root,
            &["rev-list", "--left-right", "--count", "@{upstream}...HEAD"],
            LOCAL_TIMEOUT,
        )
        .unwrap_or_default();
        let mut parts = counts.split_whitespace();
        let b = parts.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
        let a = parts.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
        (a, b)
    } else {
        (0, 0)
    };

    let mut stats = HashMap::new();
    if let Ok(unstaged_num) = run_git(root, &["diff", "--numstat"], LOCAL_TIMEOUT) {
        parse_numstat(&unstaged_num, &mut stats);
    }
    if has_head {
        if let Ok(staged_num) = run_git(root, &["diff", "--cached", "--numstat"], LOCAL_TIMEOUT) {
            parse_numstat(&staged_num, &mut stats);
        }
    }

    let status_raw = run_git(
        root,
        &["status", "--porcelain=v1", "-z", "--untracked-files=normal"],
        LOCAL_TIMEOUT,
    )
    .unwrap_or_default();
    let (files, has_conflicts, truncated) = parse_porcelain_z(&status_raw, &stats);
    let total_additions = files.iter().map(|f| f.additions).sum();
    let total_deletions = files.iter().map(|f| f.deletions).sum();

    let concepts_ignored = run_cmd(root, "git", &["check-ignore", "-q", "_concepts"], LOCAL_TIMEOUT)
        .map(|o| o.status.success())
        .unwrap_or(false);

    let gh_available = check_gh_available(root);
    let active_pr = if gh_available && !detached && !unborn && remote_url.is_some() {
        fetch_active_pr_cached(root, &branch)
    } else {
        None
    };

    Ok(GitInfo {
        is_repo: true,
        root: root.display().to_string(),
        branch,
        detached,
        unborn,
        branches,
        ahead,
        behind,
        remote_url,
        github_url,
        has_conflicts,
        concepts_ignored,
        gh_available,
        active_pr,
        files,
        total_additions,
        total_deletions,
        truncated,
    })
}

fn resolve_repo(app: &AppHandle, dir: &str) -> Result<PathBuf, String> {
    let path = workspace::allowed_dir(app, dir)?;
    repo_root(&path).ok_or_else(|| "Folder ini bukan repository Git".to_string())
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_info(app: AppHandle, dir: String) -> Result<GitInfo, String> {
    blocking(move || {
        let path = workspace::allowed_dir(&app, &dir)?;
        let Some(root) = repo_root(&path) else {
            return Ok(GitInfo {
                is_repo: false,
                root: path.display().to_string(),
                branch: String::new(),
                detached: false,
                unborn: true,
                branches: Vec::new(),
                ahead: 0,
                behind: 0,
                remote_url: None,
                github_url: None,
                has_conflicts: false,
                concepts_ignored: false,
                gh_available: false,
                active_pr: None,
                files: Vec::new(),
                total_additions: 0,
                total_deletions: 0,
                truncated: false,
            });
        };
        collect_git_info(&root)
    })
    .await
}

#[tauri::command]
pub async fn git_diff(app: AppHandle, dir: String, path: String, staged: Option<bool>) -> Result<GitDiffResult, String> {
    blocking(move || {
        let root = resolve_repo(&app, &dir)?;
        if path.trim().is_empty() || path.contains('\0') {
            return Err("Path tidak valid".into());
        }
        if is_lock_or_heavy_file(&path) {
            return Ok(GitDiffResult {
                path,
                diff: String::new(),
                omitted_reason: Some("File lockfile/minified disembunyikan agar tampilan tetap cepat.".into()),
            });
        }

        let full_path = root.join(&path);
        let is_untracked = run_git(&root, &["ls-files", "--error-unmatch", "--", &path], LOCAL_TIMEOUT).is_err();
        let diff = if is_untracked && full_path.is_file() {
            let meta = fs::metadata(&full_path).map_err(|e| e.to_string())?;
            if meta.len() as usize > MAX_UNTRACKED_PREVIEW_BYTES {
                return Ok(GitDiffResult {
                    path,
                    diff: String::new(),
                    omitted_reason: Some("File baru terlalu besar untuk ditampilkan (>64KB).".into()),
                });
            }
            let bytes = fs::read(&full_path).map_err(|e| e.to_string())?;
            if bytes.contains(&0) {
                return Ok(GitDiffResult {
                    path,
                    diff: String::new(),
                    omitted_reason: Some("File binary tidak dapat ditampilkan sebagai teks.".into()),
                });
            }
            let text = String::from_utf8_lossy(&bytes);
            let mut out = format!("--- /dev/null\n+++ b/{path}\n");
            for line in text.lines() {
                out.push('+');
                out.push_str(line);
                out.push('\n');
            }
            out
        } else if staged == Some(true) {
            run_git(&root, &["diff", "--cached", "--", &path], LOCAL_TIMEOUT)?
        } else {
            let unstaged = run_git(&root, &["diff", "--", &path], LOCAL_TIMEOUT).unwrap_or_default();
            if unstaged.trim().is_empty() {
                run_git(&root, &["diff", "--cached", "--", &path], LOCAL_TIMEOUT).unwrap_or_default()
            } else {
                unstaged
            }
        };

        if diff.len() > MAX_DIFF_BYTES {
            return Ok(GitDiffResult {
                path,
                diff: String::new(),
                omitted_reason: Some("Diff terlalu besar untuk ditampilkan (>250KB).".into()),
            });
        }

        Ok(GitDiffResult {
            path,
            diff,
            omitted_reason: None,
        })
    })
    .await
}

#[tauri::command]
pub async fn git_commit(
    app: AppHandle,
    dir: String,
    message: String,
    paths: Option<Vec<String>>,
    amend: Option<bool>,
) -> Result<GitInfo, String> {
    blocking(move || {
        let root = resolve_repo(&app, &dir)?;
        let msg = message.trim();
        if msg.is_empty() {
            return Err("Pesan commit tidak boleh kosong".into());
        }
        match paths {
            Some(list) if !list.is_empty() => {
                let mut args = vec!["add", "--"];
                for p in &list {
                    args.push(p.as_str());
                }
                run_git(&root, &args, LOCAL_TIMEOUT)?;
            }
            _ => {
                run_git(&root, &["add", "-A"], LOCAL_TIMEOUT)?;
            }
        }
        let mut commit_args = vec!["commit", "-m", msg];
        if amend == Some(true) {
            commit_args.push("--amend");
        }
        run_git(&root, &commit_args, LOCAL_TIMEOUT)?;
        collect_git_info(&root)
    })
    .await
}

#[tauri::command]
pub async fn git_discard(app: AppHandle, dir: String, path: String) -> Result<GitInfo, String> {
    blocking(move || {
        let root = resolve_repo(&app, &dir)?;
        let is_tracked = run_git(&root, &["ls-files", "--error-unmatch", "--", &path], LOCAL_TIMEOUT).is_ok();
        if is_tracked {
            let _ = run_git(&root, &["reset", "HEAD", "--", &path], LOCAL_TIMEOUT);
            run_git(&root, &["checkout", "--", &path], LOCAL_TIMEOUT)?;
        } else {
            let target = root.join(&path);
            let canonical = fs::canonicalize(&target).map_err(|_| "Berkas tidak ditemukan".to_string())?;
            if !canonical.starts_with(&root) {
                return Err("Path di luar repository".into());
            }
            if canonical.is_dir() {
                fs::remove_dir_all(&canonical).map_err(|e| e.to_string())?;
            } else {
                fs::remove_file(&canonical).map_err(|e| e.to_string())?;
            }
        }
        collect_git_info(&root)
    })
    .await
}

#[tauri::command]
pub async fn git_fetch(app: AppHandle, dir: String) -> Result<GitInfo, String> {
    blocking(move || {
        let root = resolve_repo(&app, &dir)?;
        run_git(&root, &["fetch", "--prune"], NETWORK_TIMEOUT)?;
        collect_git_info(&root)
    })
    .await
}

#[tauri::command]
pub async fn git_pull(app: AppHandle, dir: String) -> Result<GitInfo, String> {
    blocking(move || {
        let root = resolve_repo(&app, &dir)?;
        run_git(&root, &["pull", "--ff-only"], NETWORK_TIMEOUT)?;
        collect_git_info(&root)
    })
    .await
}

#[tauri::command]
pub async fn git_push(app: AppHandle, dir: String) -> Result<GitInfo, String> {
    blocking(move || {
        let root = resolve_repo(&app, &dir)?;
        let has_upstream = run_git(&root, &["rev-parse", "--abbrev-ref", "@{upstream}"], LOCAL_TIMEOUT).is_ok();
        if has_upstream {
            run_git(&root, &["push"], NETWORK_TIMEOUT)?;
        } else {
            let branch = run_git(&root, &["symbolic-ref", "--short", "HEAD"], LOCAL_TIMEOUT)?;
            run_git(&root, &["push", "-u", "origin", branch.trim()], NETWORK_TIMEOUT)?;
        }
        collect_git_info(&root)
    })
    .await
}

#[tauri::command]
pub async fn git_checkout(
    app: AppHandle,
    dir: String,
    branch: String,
    create: bool,
    stash_dirty: Option<bool>,
) -> Result<GitInfo, String> {
    blocking(move || {
        let root = resolve_repo(&app, &dir)?;
        let branch = branch.trim();
        if branch.is_empty() || branch.starts_with('-') || branch.contains(' ') {
            return Err("Nama branch tidak valid".into());
        }
        if stash_dirty == Some(true) {
            let _ = run_git(&root, &["stash", "push", "-u", "-m", "kanvas auto-stash"], LOCAL_TIMEOUT);
        }
        if create {
            run_git(&root, &["checkout", "-b", branch], LOCAL_TIMEOUT)?;
        } else {
            run_git(&root, &["checkout", branch], LOCAL_TIMEOUT)?;
        }
        collect_git_info(&root)
    })
    .await
}

#[tauri::command]
pub fn git_init(app: AppHandle, dir: String) -> Result<GitInfo, String> {
    let path = workspace::allowed_dir(&app, &dir)?;
    run_git(&path, &["init"], LOCAL_TIMEOUT)?;
    let root = repo_root(&path).unwrap_or(path);
    collect_git_info(&root)
}

#[tauri::command]
pub fn git_exclude_concepts(app: AppHandle, dir: String) -> Result<GitInfo, String> {
    let root = resolve_repo(&app, &dir)?;
    let git_dir_raw = run_git(&root, &["rev-parse", "--git-dir"], LOCAL_TIMEOUT)?;
    let git_dir = {
        let candidate = PathBuf::from(git_dir_raw.trim());
        if candidate.is_absolute() {
            candidate
        } else {
            root.join(candidate)
        }
    };
    let exclude_path = git_dir.join("info").join("exclude");
    if let Some(parent) = exclude_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let existing = fs::read_to_string(&exclude_path).unwrap_or_default();
    if !existing.lines().any(|line| line.trim() == "_concepts/" || line.trim() == "_concepts") {
        let mut next = existing;
        if !next.is_empty() && !next.ends_with('\n') {
            next.push('\n');
        }
        next.push_str("_concepts/\n");
        fs::write(&exclude_path, next).map_err(|e| e.to_string())?;
    }
    collect_git_info(&root)
}

#[tauri::command]
pub fn git_create_pr(
    app: AppHandle,
    dir: String,
    title: String,
    body: String,
    draft: bool,
) -> Result<String, String> {
    let root = resolve_repo(&app, &dir)?;
    let mut args = vec!["pr", "create", "--title", title.trim(), "--body", body.trim()];
    if draft {
        args.push("--draft");
    }
    let out = run_cmd(&root, "gh", &args, NETWORK_TIMEOUT)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if stderr.is_empty() {
            "Gagal membuat Pull Request lewat gh CLI".into()
        } else {
            stderr
        })
    }
}

#[tauri::command]
pub fn git_checkout_pr(app: AppHandle, dir: String, pr_ref: String) -> Result<GitInfo, String> {
    let root = resolve_repo(&app, &dir)?;
    let pr_ref = pr_ref.trim();
    if pr_ref.is_empty() || pr_ref.starts_with('-') {
        return Err("Nomor atau URL PR tidak valid".into());
    }
    let out = run_cmd(&root, "gh", &["pr", "checkout", pr_ref], NETWORK_TIMEOUT)?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Gagal checkout PR lewat gh CLI".into()
        } else {
            stderr
        });
    }
    collect_git_info(&root)
}

#[tauri::command]
pub fn git_clone(
    app: AppHandle,
    url: String,
    target_parent: Option<String>,
    name: Option<String>,
) -> Result<workspace::Folder, String> {
    let url = url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://") || url.starts_with("git@")) {
        return Err("URL repository harus diawali https:// atau git@".into());
    }
    let repo_name = name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            url.trim_end_matches('/')
                .rsplit('/')
                .next()
                .unwrap_or("repo")
                .trim_end_matches(".git")
        });
    if repo_name.is_empty() || repo_name.starts_with('.') || repo_name.contains(['/', '\\', ':', '\0']) {
        return Err("Nama folder repository tidak valid".into());
    }
    let parent = match target_parent {
        Some(p) if !p.trim().is_empty() => fs::canonicalize(p.trim()).map_err(|_| "Folder tujuan tidak ditemukan".to_string())?,
        _ => workspace::default_projects_dir(&app)?,
    };
    let dest = parent.join(repo_name);
    if dest.exists() {
        return Err(format!("Folder {} sudah ada", dest.display()));
    }
    let dest_str = dest.to_string_lossy().into_owned();
    let out = run_cmd(&parent, "git", &["clone", url, &dest_str], Duration::from_secs(90))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() { "git clone gagal".into() } else { stderr });
    }
    workspace::folder_add(app, dest_str)
}

#[tauri::command]
pub fn git_generate_commit_message(
    app: AppHandle,
    dir: String,
    model: Option<String>,
) -> Result<String, String> {
    let root = resolve_repo(&app, &dir)?;
    let mut diff = run_git(&root, &["diff", "--cached", "--", ".", ":(exclude)package-lock.json", ":(exclude)Cargo.lock", ":(exclude)pnpm-lock.yaml"], LOCAL_TIMEOUT)
        .unwrap_or_default();
    if diff.trim().is_empty() {
        diff = run_git(&root, &["diff", "--", ".", ":(exclude)package-lock.json", ":(exclude)Cargo.lock", ":(exclude)pnpm-lock.yaml"], LOCAL_TIMEOUT)
            .unwrap_or_default();
    }
    let status = run_git(&root, &["status", "--short"], LOCAL_TIMEOUT).unwrap_or_default();
    if diff.trim().is_empty() && status.trim().is_empty() {
        return Err("Tidak ada perubahan untuk dirangkum".into());
    }
    let snippet: String = diff.chars().take(12_000).collect();
    let prompt = format!(
        "Write ONE concise conventional-style git commit message line (max 72 chars, imperative mood, no quotes, no markdown, no explanation) summarizing these changes.\n\nGit status:\n{status}\n\nDiff excerpt:\n{snippet}"
    );
    claude::run_one_shot(&app, &root, &prompt, model.as_deref())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub worktree_dir: String,
    pub branch: String,
}

#[tauri::command]
pub fn git_worktree_add(
    app: AppHandle,
    dir: String,
    branch_name: Option<String>,
) -> Result<WorktreeInfo, String> {
    let root = resolve_repo(&app, &dir)?;
    let wt_base = workspace::worktrees_dir(&app)?;
    fs::create_dir_all(&wt_base).map_err(|e| e.to_string())?;

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let repo_slug = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("repo")
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect::<String>();
    let dest = wt_base.join(format!("{repo_slug}-{stamp}"));
    let branch = branch_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.starts_with('-'))
        .map(str::to_owned)
        .unwrap_or_else(|| format!("kanvas/{stamp}"));

    let dest_str = dest.to_string_lossy().into_owned();
    run_git(&root, &["worktree", "add", "-b", &branch, &dest_str], LOCAL_TIMEOUT)?;
    let canonical = fs::canonicalize(&dest).unwrap_or(dest);
    Ok(WorktreeInfo {
        worktree_dir: canonical.to_string_lossy().into_owned(),
        branch,
    })
}

#[tauri::command]
pub fn git_worktree_remove(
    app: AppHandle,
    dir: String,
    worktree_dir: String,
    force: bool,
) -> Result<(), String> {
    let root = resolve_repo(&app, &dir)?;
    let wt_base = workspace::worktrees_dir(&app)?;
    let wt_base_canon = fs::canonicalize(&wt_base).unwrap_or(wt_base);
    let target = fs::canonicalize(&worktree_dir).unwrap_or_else(|_| PathBuf::from(&worktree_dir));
    if !target.starts_with(&wt_base_canon) {
        return Err("Lokasi worktree tidak valid".into());
    }
    let target_str = target.to_string_lossy().into_owned();
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(&target_str);
    run_git(&root, &args, LOCAL_TIMEOUT)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_github_remotes() {
        assert_eq!(
            remote_to_github_url("git@github.com:zamrud/canvas-design.git"),
            Some("https://github.com/zamrud/canvas-design".into())
        );
        assert_eq!(
            remote_to_github_url("https://github.com/zamrud/canvas-design.git"),
            Some("https://github.com/zamrud/canvas-design".into())
        );
        assert_eq!(
            remote_to_github_url("https://gitlab.com/org/repo.git"),
            None
        );
    }

    #[test]
    fn parses_porcelain_and_numstat() {
        let mut stats = HashMap::new();
        parse_numstat("12\t3\tsrc/App.tsx\n-\t-\tlogo.png\n", &mut stats);
        let raw = " M src/App.tsx\0?? src/new.ts\0UU src/conflict.ts\0";
        let (files, conflicts, truncated) = parse_porcelain_z(raw, &stats);
        assert!(!truncated);
        assert!(conflicts);
        assert_eq!(files.len(), 3);
        assert_eq!(files[0].status, "M");
        assert_eq!(files[0].additions, 12);
        assert_eq!(files[0].deletions, 3);
        assert_eq!(files[1].status, "?");
        assert!(files[2].conflict);
    }
}
