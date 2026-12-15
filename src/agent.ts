import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Effort, ModelId, Permission } from "./models";

export interface ClaudeStatus {
  installed: boolean;
  loggedIn: boolean;
  authMethod: string | null;
  email: string | null;
  orgName: string | null;
  subscriptionType: string | null;
  binaryPath: string | null;
}

export interface AgentEventPayload {
  type: string;
  [key: string]: unknown;
}

export interface AgentEnvelope {
  runId: string;
  event: AgentEventPayload;
}

export interface AgentDone {
  runId: string;
  ok: boolean;
  stderr: string;
}

export interface RunRequest {
  runId: string;
  projectDir: string;
  sessionId: string;
  resume: boolean;
  model: ModelId;
  effort: Effort | null;
  permission: Permission;
  prompt: string;
  scope?: "concept" | "repo";
}

export interface FolderEntry {
  name: string;
  dir: string;
  repoDir?: string;
  hasIndex: boolean;
  external: boolean;
}

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const browserFolders = new Map<string, FolderEntry>([
  [
    "/browser-preview/contoh-preview",
    {
      name: "contoh-preview",
      dir: "/browser-preview/contoh-preview",
      hasIndex: true,
      external: false,
    },
  ],
]);

const SAMPLE_HTML = `<!doctype html>
<html lang="id">
  <head>
    <meta charset="utf-8" />
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        background: #ffffff;
        color: #1c1917;
      }
      .card {
        width: 360px;
        padding: 28px;
        border-radius: 16px;
        background: #ffffff;
        border: 1px solid #e7e5e4;
      }
      .badge {
        display: inline-block;
        padding: 4px 10px;
        border-radius: 999px;
        background: #e7e5e4;
        font-size: 12px;
        font-weight: 600;
      }
      h1 { margin: 14px 0 8px; font-size: 22px; }
      p { margin: 0; color: #57534e; line-height: 1.5; font-size: 14px; }
    </style>
  </head>
  <body>
    <main class="card">
      <span class="badge">Browser Preview · :4005</span>
      <h1>Kanvas Desain</h1>
      <p>Pratinjau UI berjalan di browser. Untuk akses file lokal dan Claude CLI, jalankan via Tauri desktop.</p>
    </main>
  </body>
</html>`;

const browserPages = new Map<string, Record<string, string>>([
  ["/browser-preview/contoh-preview", { "index.html": SAMPLE_HTML }],
]);

const browserDoneListeners = new Set<(done: AgentDone) => void>();

let serverAvailable: Promise<boolean> | null = null;

const hasServer = (): Promise<boolean> => {
  if (isTauri() || typeof window === "undefined") return Promise.resolve(false);
  if (!serverAvailable) {
    serverAvailable = fetch("/api/claude_status", { method: "GET" })
      .then((res) => res.ok)
      .catch(() => false);
  }
  return serverAvailable;
};

async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(path, { method: "GET" });
  if (!res.ok) throw new Error((await res.text()) || res.statusText);
  return (await res.json()) as T;
}

async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.text()) || res.statusText);
  return (await res.json()) as T;
}

const wsAgentEventListeners = new Set<(envelope: AgentEnvelope) => void>();
const wsAgentDoneListeners = new Set<(done: AgentDone) => void>();
const wsProjectListeners = new Set<(dir: string) => void>();
let wsSocket: WebSocket | null = null;
let wsReconnectTimer: number | null = null;

const ensureWs = () => {
  if (wsSocket && (wsSocket.readyState === WebSocket.OPEN || wsSocket.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(`${proto}//${window.location.host}/ws`);
  wsSocket = socket;

  socket.onmessage = (msg) => {
    try {
      const parsed = JSON.parse(String(msg.data)) as { event?: string; payload?: unknown };
      if (parsed.event === "agent-event" && parsed.payload) {
        wsAgentEventListeners.forEach((fn) => fn(parsed.payload as AgentEnvelope));
      } else if (parsed.event === "agent-done" && parsed.payload) {
        wsAgentDoneListeners.forEach((fn) => fn(parsed.payload as AgentDone));
      } else if (parsed.event === "project-changed" && typeof parsed.payload === "string") {
        const dir = parsed.payload;
        wsProjectListeners.forEach((fn) => fn(dir));
      }
    } catch {
      // Ignore malformed frames.
    }
  };

  socket.onclose = () => {
    if (wsSocket === socket) wsSocket = null;
    const hasListeners =
      wsAgentEventListeners.size > 0 ||
      wsAgentDoneListeners.size > 0 ||
      wsProjectListeners.size > 0;
    if (hasListeners && wsReconnectTimer === null) {
      wsReconnectTimer = window.setTimeout(() => {
        wsReconnectTimer = null;
        ensureWs();
      }, 1500);
    }
  };
};

export const claudeStatus = async (): Promise<ClaudeStatus> => {
  if (isTauri()) return invoke<ClaudeStatus>("claude_status");
  if (await hasServer()) return apiGet<ClaudeStatus>("/api/claude_status");
  return {
    installed: true,
    loggedIn: true,
    authMethod: "browser-preview",
    email: "preview@localhost",
    orgName: null,
    subscriptionType: "Browser Preview",
    binaryPath: null,
  };
};

export const setClaudePath = async (path: string | null): Promise<void> => {
  if (isTauri()) return invoke<void>("claude_set_path", { path });
  if (await hasServer()) return apiPost<void>("/api/claude_set_path", { path });
};

export const installClaude = async (): Promise<void> => {
  if (isTauri()) return invoke<void>("claude_install");
  if (await hasServer()) return apiPost<void>("/api/claude_install", {});
};

export const runAgent = async (request: RunRequest): Promise<void> => {
  if (isTauri()) return invoke<void>("agent_run", { request });
  if (await hasServer()) return apiPost<void>("/api/agent_run", { request });
  queueMicrotask(() => {
    const notice: AgentDone = {
      runId: request.runId,
      ok: false,
      stderr: "Mode browser preview: jalankan kanvas-server atau Tauri untuk menjalankan Claude CLI.",
    };
    browserDoneListeners.forEach((listener) => listener(notice));
  });
};

export const cancelAgent = async (): Promise<void> => {
  if (isTauri()) return invoke<void>("agent_cancel");
  if (await hasServer()) return apiPost<void>("/api/agent_cancel", {});
};

export const readProjectHtml = async (projectDir: string, page: string): Promise<string | null> => {
  if (isTauri()) return invoke<string | null>("project_html", { projectDir, page });
  if (await hasServer()) return apiPost<string | null>("/api/project_html", { projectDir, page });
  return browserPages.get(projectDir)?.[page] ?? null;
};

export const writeProjectHtml = async (
  projectDir: string,
  page: string,
  html: string,
): Promise<void> => {
  if (isTauri()) return invoke<void>("project_write_html", { projectDir, page, html });
  const prev = browserPages.get(projectDir) ?? {};
  browserPages.set(projectDir, { ...prev, [page]: html });
};

/** The project's locked design system (DESIGN.md), or null when none has been saved yet. */
export const readProjectDesign = async (projectDir: string): Promise<string | null> => {
  if (isTauri()) return invoke<string | null>("project_design_read", { projectDir });
  return null;
};

/** Locks the design system into the project: DESIGN.md for agents, design-tokens.css for pages. */
export const writeProjectDesign = async (projectDir: string, markdown: string, css: string): Promise<void> => {
  if (isTauri()) return invoke<void>("project_design_write", { projectDir, markdown, css });
};

export const readDesignSceneFile = async (projectDir: string): Promise<string | null> => {
  if (isTauri()) return invoke<string | null>("design_scene_read", { projectDir });
  return null;
};

export const writeDesignSceneFile = async (projectDir: string, json: string): Promise<void> => {
  if (isTauri()) return invoke<void>("design_scene_write", { projectDir, json });
};

export interface PageNoteEntry {
  text: string;
  updatedAt: string;
}

const NOTES_LS_PREFIX = "kanvas.pageNotes.v1:";

export const projectNotesRead = async (projectDir: string): Promise<Record<string, PageNoteEntry>> => {
  try {
    let raw: string | null = null;
    if (isTauri()) {
      raw = await invoke<string | null>("project_notes_read", { projectDir });
    } else if (typeof localStorage !== "undefined") {
      raw = localStorage.getItem(`${NOTES_LS_PREFIX}${projectDir}`);
    }
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { version?: number; notes?: Record<string, unknown> } | Record<string, unknown>;
    const source = parsed && typeof parsed === "object" && "notes" in parsed && parsed.notes && typeof parsed.notes === "object"
      ? (parsed.notes as Record<string, unknown>)
      : (parsed as Record<string, unknown>);
    const out: Record<string, PageNoteEntry> = {};
    for (const [k, v] of Object.entries(source)) {
      if (k === "version") continue;
      if (typeof v === "string" && v.trim()) {
        out[k] = { text: v, updatedAt: "" };
      } else if (v && typeof v === "object" && typeof (v as PageNoteEntry).text === "string") {
        const entry = v as PageNoteEntry;
        if (entry.text.trim()) out[k] = { text: entry.text, updatedAt: entry.updatedAt ?? "" };
      }
    }
    return out;
  } catch {
    return {};
  }
};

export const projectNotesWrite = async (projectDir: string, notes: Record<string, PageNoteEntry>): Promise<void> => {
  const clean: Record<string, PageNoteEntry> = {};
  for (const [k, v] of Object.entries(notes)) {
    if (v?.text?.trim()) clean[k] = { text: v.text, updatedAt: v.updatedAt || new Date().toISOString() };
  }
  const payload = JSON.stringify({ version: 1, notes: clean }, null, 2);
  if (isTauri()) {
    await invoke<void>("project_notes_write", { projectDir, json: payload });
    return;
  }
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(`${NOTES_LS_PREFIX}${projectDir}`, payload);
  }
};

export const projectPages = async (dir: string): Promise<string[]> => {
  if (isTauri()) return invoke<string[]>("project_pages", { dir });
  if (await hasServer()) return apiPost<string[]>("/api/project_pages", { dir });
  return Object.keys(browserPages.get(dir) ?? {});
};

export const watchProject = async (dir: string): Promise<void> => {
  if (isTauri()) return invoke<void>("watch_project", { dir });
  if (await hasServer()) return apiPost<void>("/api/watch_project", { dir });
};

export const attachFile = async (projectDir: string, name: string, data: number[]): Promise<string> => {
  if (isTauri()) return invoke<string>("project_attach", { projectDir, name, data });
  if (await hasServer()) return apiPost<string>("/api/project_attach", { projectDir, name, data });
  return name;
};

const headerText = (value: string) => encodeURIComponent(value);

/** Keeps an uploaded asset in the project, under `<folder>/<role>/`, and returns its path inside the project (how pages refer to it). */
export const saveAsset = async (projectDir: string, folder: string, role: string, name: string, blob: Blob): Promise<string> => {
  if (!isTauri()) throw new Error("Saving assets needs the desktop app");
  return invoke<string>("project_asset_save", await blob.arrayBuffer(), {
    headers: { "x-project": headerText(projectDir), "x-folder": headerText(folder), "x-role": headerText(role), "x-name": headerText(name) },
  });
};

export const draftCreate = async (): Promise<string> => {
  if (isTauri()) return invoke<string>("draft_create");
  if (await hasServer()) return apiPost<string>("/api/draft_create", {});
  const dir = `/browser-preview/draft-${crypto.randomUUID().slice(0, 8)}`;
  browserPages.set(dir, { "index.html": SAMPLE_HTML });
  return dir;
};

export const folderProjects = async (): Promise<FolderEntry[]> => {
  if (isTauri()) return invoke<FolderEntry[]>("folder_projects");
  if (await hasServer()) return apiGet<FolderEntry[]>("/api/folder_projects");
  return [...browserFolders.values()];
};

export const folderCreate = async (name: string): Promise<FolderEntry> => {
  if (isTauri()) return invoke<FolderEntry>("folder_create", { name });
  if (await hasServer()) return apiPost<FolderEntry>("/api/folder_create", { name });
  const entry: FolderEntry = {
    name,
    dir: `/browser-preview/${name}`,
    hasIndex: true,
    external: false,
  };
  browserFolders.set(entry.dir, entry);
  browserPages.set(entry.dir, { "index.html": SAMPLE_HTML });
  return entry;
};

export const folderAdd = async (dir: string): Promise<FolderEntry> => {
  if (isTauri()) return invoke<FolderEntry>("folder_add", { dir });
  if (await hasServer()) return apiPost<FolderEntry>("/api/folder_add", { dir });
  const name = dir.split("/").filter(Boolean).pop() ?? "folder";
  const entry: FolderEntry = { name, dir, hasIndex: true, external: true };
  browserFolders.set(dir, entry);
  browserPages.set(dir, { "index.html": SAMPLE_HTML });
  return entry;
};

export const folderForget = async (dir: string): Promise<void> => {
  if (isTauri()) return invoke<void>("folder_forget", { dir });
  if (await hasServer()) return apiPost<void>("/api/folder_forget", { dir });
  browserFolders.delete(dir);
};

export const projectRemove = async (dir: string): Promise<void> => {
  if (isTauri()) return invoke<void>("project_remove", { dir });
  if (await hasServer()) return apiPost<void>("/api/project_remove", { dir });
  browserFolders.delete(dir);
  browserPages.delete(dir);
};

export const projectReveal = async (dir: string, page: string): Promise<void> => {
  if (isTauri()) return invoke<void>("project_reveal", { dir, page });
  if (await hasServer()) return apiPost<void>("/api/project_reveal", { dir, page });
};

export const proxyUrl = async (url: string): Promise<string> => {
  if (isTauri()) return invoke<string>("proxy_url", { url }).catch(() => url);
  if (await hasServer()) return apiPost<string>("/api/proxy_url", { url }).catch(() => url);
  return url;
};

export const repoWebviewSync = async (
  label: string,
  url: string,
  x: number,
  y: number,
  width: number,
  height: number,
  visible: boolean,
): Promise<void> => {
  if (isTauri()) return invoke<void>("repo_webview_sync", { label, url, x, y, width, height, visible });
};

export const repoWebviewNavigate = async (label: string, url: string): Promise<void> => {
  if (isTauri()) return invoke<void>("repo_webview_navigate", { label, url });
};

export const repoWebviewEval = async (label: string, script: string): Promise<void> => {
  if (isTauri()) return invoke<void>("repo_webview_eval", { label, script });
};

export const repoWebviewClose = async (label: string): Promise<void> => {
  if (isTauri()) return invoke<void>("repo_webview_close", { label });
};

export const repoWebviewHideAll = async (): Promise<void> => {
  if (isTauri()) return invoke<void>("repo_webview_hide_all");
};

export const listenRepoWebviewUrl = async (
  handler: (payload: { label: string; url: string }) => void,
): Promise<() => void> => {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string; url: string }>("repo-webview-url", (event) => {
    handler(event.payload);
  });
};

export const pickFolder = async (): Promise<string | null | undefined> => {
  if (await hasServer()) return apiPost<string | null>("/api/pick_folder", {});
  return undefined;
};

export const pageCreate = async (dir: string): Promise<string> => {
  if (isTauri()) return invoke<string>("project_page_create", { dir });
  if (await hasServer()) return apiPost<string>("/api/project_page_create", { dir });
  const pages = browserPages.get(dir) ?? {};
  let index = Object.keys(pages).length + 1;
  let filename = `page-${index}.html`;
  while (filename in pages) {
    index += 1;
    filename = `page-${index}.html`;
  }
  browserPages.set(dir, { ...pages, [filename]: SAMPLE_HTML });
  return filename;
};

export const pagesDelete = async (dir: string, files: string[]): Promise<void> => {
  if (files.length === 0) return;
  if (isTauri()) return invoke<void>("project_pages_delete", { dir, files });
  if (await hasServer()) return apiPost<void>("/api/project_pages_delete", { dir, files });
  const pages = browserPages.get(dir);
  if (!pages) return;
  const next = { ...pages };
  for (const file of files) delete next[file];
  browserPages.set(dir, next);
};

export interface CanvasHubEntry {
  kind: "folder" | "project";
  name: string;
  dir: string;
  pageCount: number;
  childCount: number;
  updatedAt: number;
  previewHtmls: string[];
}

export interface CanvasHubList {
  entries: CanvasHubEntry[];
  rootPageCount: number;
  rootPreviewHtmls: string[];
}

export const canvasHubList = async (dir: string): Promise<CanvasHubList> => {
  if (isTauri()) return invoke<CanvasHubList>("canvas_hub_list", { dir });
  return { entries: [], rootPageCount: 0, rootPreviewHtmls: [] };
};

export const canvasHubCreate = async (
  parentDir: string,
  name: string,
  kind: "folder" | "project",
): Promise<CanvasHubEntry> => {
  if (!isTauri()) throw new Error("Canvas Hub requires the desktop app");
  return invoke<CanvasHubEntry>("canvas_hub_create", { parentDir, name, kind });
};

export const canvasHubMove = async (
  fromDir: string,
  targetParentDir: string,
): Promise<CanvasHubEntry> => {
  if (!isTauri()) throw new Error("Canvas Hub requires the desktop app");
  return invoke<CanvasHubEntry>("canvas_hub_move", { fromDir, targetParentDir });
};

export const canvasHubRename = async (
  dir: string,
  newName: string,
): Promise<CanvasHubEntry> => {
  if (!isTauri()) throw new Error("Canvas Hub requires the desktop app");
  return invoke<CanvasHubEntry>("canvas_hub_rename", { dir, newName });
};

export async function listenProjectChanged(
  projectDir: string,
  onChange: () => void,
): Promise<UnlistenFn> {
  if (isTauri()) {
    return listen<string>("project-changed", (event) => {
      if (event.payload === projectDir) onChange();
    });
  }
  if (await hasServer()) {
    const handler = (dir: string) => {
      if (dir === projectDir) onChange();
    };
    wsProjectListeners.add(handler);
    ensureWs();
    return () => {
      wsProjectListeners.delete(handler);
    };
  }
  return () => undefined;
}

export async function listenAgent(
  onEvent: (envelope: AgentEnvelope) => void,
  onDone: (done: AgentDone) => void,
): Promise<UnlistenFn> {
  if (isTauri()) {
    const unlistenEvent = await listen<AgentEnvelope>("agent-event", (message) =>
      onEvent(message.payload),
    );
    const unlistenDone = await listen<AgentDone>("agent-done", (message) =>
      onDone(message.payload),
    );
    return () => {
      unlistenEvent();
      unlistenDone();
    };
  }
  if (await hasServer()) {
    wsAgentEventListeners.add(onEvent);
    wsAgentDoneListeners.add(onDone);
    ensureWs();
    return () => {
      wsAgentEventListeners.delete(onEvent);
      wsAgentDoneListeners.delete(onDone);
    };
  }
  browserDoneListeners.add(onDone);
  return () => {
    browserDoneListeners.delete(onDone);
  };
}

export interface GitFileChange {
  path: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
  additions: number;
  deletions: number;
  conflict: boolean;
}

export interface GitPrInfo {
  number: number;
  title: string;
  url: string;
  state: string;
  isDraft: boolean;
  baseRef: string;
}

export interface GitInfo {
  isRepo: boolean;
  root: string;
  branch: string;
  detached: boolean;
  unborn: boolean;
  branches: string[];
  ahead: number;
  behind: number;
  remoteUrl: string | null;
  githubUrl: string | null;
  hasConflicts: boolean;
  conceptsIgnored: boolean;
  ghAvailable: boolean;
  activePr: GitPrInfo | null;
  files: GitFileChange[];
  totalAdditions: number;
  totalDeletions: number;
  truncated: boolean;
}

export interface GitDiffResult {
  path: string;
  diff: string;
  omittedReason: string | null;
}

export interface RepoFileEntry {
  path: string;
  size: number;
}

export interface RepoFileContent {
  path: string;
  content: string;
  omittedReason: string | null;
}

export interface ProjectScript {
  name: string;
  command: string;
}

export interface RunningScriptInfo {
  id: string;
  dir: string;
  name: string;
  running: boolean;
  logs: string[];
}

export interface LocalServerInfo {
  port: number;
  url: string;
}

const EMPTY_GIT: GitInfo = {
  isRepo: false,
  root: "",
  branch: "",
  detached: false,
  unborn: true,
  branches: [],
  ahead: 0,
  behind: 0,
  remoteUrl: null,
  githubUrl: null,
  hasConflicts: false,
  conceptsIgnored: false,
  ghAvailable: false,
  activePr: null,
  files: [],
  totalAdditions: 0,
  totalDeletions: 0,
  truncated: false,
};

export const gitInfo = async (dir: string): Promise<GitInfo> => {
  if (isTauri()) return invoke<GitInfo>("git_info", { dir });
  return { ...EMPTY_GIT, root: dir };
};

export const gitDiff = async (dir: string, path: string, staged?: boolean): Promise<GitDiffResult> => {
  if (isTauri()) return invoke<GitDiffResult>("git_diff", { dir, path, staged: staged ?? null });
  return { path, diff: "", omittedReason: "Mode desktop Tauri diperlukan untuk Git diff." };
};

export const gitCommit = async (
  dir: string,
  message: string,
  paths?: string[],
  amend?: boolean,
): Promise<GitInfo> => {
  if (!isTauri()) throw new Error("Operasi Git memerlukan aplikasi desktop Tauri");
  return invoke<GitInfo>("git_commit", { dir, message, paths: paths ?? null, amend: amend ?? null });
};

export const gitDiscard = async (dir: string, path: string): Promise<GitInfo> => {
  if (!isTauri()) throw new Error("Operasi Git memerlukan aplikasi desktop Tauri");
  return invoke<GitInfo>("git_discard", { dir, path });
};

export const gitFetch = async (dir: string): Promise<GitInfo> => {
  if (!isTauri()) throw new Error("Operasi Git memerlukan aplikasi desktop Tauri");
  return invoke<GitInfo>("git_fetch", { dir });
};

export const gitPull = async (dir: string): Promise<GitInfo> => {
  if (!isTauri()) throw new Error("Operasi Git memerlukan aplikasi desktop Tauri");
  return invoke<GitInfo>("git_pull", { dir });
};

export const gitPush = async (dir: string): Promise<GitInfo> => {
  if (!isTauri()) throw new Error("Operasi Git memerlukan aplikasi desktop Tauri");
  return invoke<GitInfo>("git_push", { dir });
};

export const gitCheckout = async (
  dir: string,
  branch: string,
  create: boolean,
  stashDirty?: boolean,
): Promise<GitInfo> => {
  if (!isTauri()) throw new Error("Operasi Git memerlukan aplikasi desktop Tauri");
  return invoke<GitInfo>("git_checkout", { dir, branch, create, stashDirty: stashDirty ?? null });
};

export const gitInit = async (dir: string): Promise<GitInfo> => {
  if (!isTauri()) throw new Error("Operasi Git memerlukan aplikasi desktop Tauri");
  return invoke<GitInfo>("git_init", { dir });
};

export const gitExcludeConcepts = async (dir: string): Promise<GitInfo> => {
  if (!isTauri()) throw new Error("Operasi Git memerlukan aplikasi desktop Tauri");
  return invoke<GitInfo>("git_exclude_concepts", { dir });
};

export const gitCreatePr = async (
  dir: string,
  title: string,
  body: string,
  draft: boolean,
): Promise<string> => {
  if (!isTauri()) throw new Error("Operasi GitHub PR memerlukan aplikasi desktop Tauri");
  return invoke<string>("git_create_pr", { dir, title, body, draft });
};

export const gitCheckoutPr = async (dir: string, prRef: string): Promise<GitInfo> => {
  if (!isTauri()) throw new Error("Operasi GitHub PR memerlukan aplikasi desktop Tauri");
  return invoke<GitInfo>("git_checkout_pr", { dir, prRef });
};

export const gitClone = async (
  url: string,
  targetParent?: string,
  name?: string,
): Promise<FolderEntry> => {
  if (!isTauri()) throw new Error("Git clone memerlukan aplikasi desktop Tauri");
  return invoke<FolderEntry>("git_clone", {
    url,
    targetParent: targetParent ?? null,
    name: name ?? null,
  });
};

export const gitGenerateCommitMessage = async (dir: string, model?: string): Promise<string> => {
  if (!isTauri()) throw new Error("AI Commit Message memerlukan aplikasi desktop Tauri");
  return invoke<string>("git_generate_commit_message", { dir, model: model ?? null });
};

export const repoFiles = async (dir: string): Promise<RepoFileEntry[]> => {
  if (isTauri()) return invoke<RepoFileEntry[]>("repo_files", { dir });
  return [];
};

export const repoReadFile = async (dir: string, path: string): Promise<RepoFileContent> => {
  if (isTauri()) return invoke<RepoFileContent>("repo_read_file", { dir, path });
  return { path, content: "", omittedReason: "Desktop Tauri diperlukan untuk membaca berkas repo." };
};

export const repoScripts = async (dir: string): Promise<ProjectScript[]> => {
  if (isTauri()) return invoke<ProjectScript[]>("repo_scripts", { dir });
  return [];
};

export const repoScriptStart = async (dir: string, name: string): Promise<RunningScriptInfo> => {
  if (!isTauri()) throw new Error("Script runner memerlukan aplikasi desktop Tauri");
  return invoke<RunningScriptInfo>("repo_script_start", { dir, name });
};

export const repoScriptStop = async (id: string): Promise<void> => {
  if (isTauri()) return invoke<void>("repo_script_stop", { id });
};

export const repoScriptList = async (dir?: string): Promise<RunningScriptInfo[]> => {
  if (isTauri()) return invoke<RunningScriptInfo[]>("repo_script_list", { dir: dir ?? null });
  return [];
};

export const repoLocalServers = async (): Promise<LocalServerInfo[]> => {
  if (isTauri()) return invoke<LocalServerInfo[]>("repo_local_servers");
  return [];
};

export const repoOpenExternal = async (dir: string, target: string): Promise<void> => {
  if (isTauri()) return invoke<void>("repo_open_external", { dir, target });
  if (target.startsWith("http")) window.open(target, "_blank", "noopener");
};

export const conceptPromote = async (
  draftDir: string,
  name: string,
  initGit: boolean,
  moveSource: boolean,
  targetParent?: string,
): Promise<FolderEntry> => {
  if (!isTauri()) throw new Error("Promote ke Project memerlukan aplikasi desktop Tauri");
  return invoke<FolderEntry>("concept_promote", {
    draftDir,
    targetParent: targetParent ?? null,
    name,
    initGit,
    moveSource,
  });
};

export const conceptHandoff = async (
  sourceDir: string,
  targetRepoDir: string,
  slug: string,
): Promise<string> => {
  if (!isTauri()) throw new Error("Handoff ke Project memerlukan aplikasi desktop Tauri");
  return invoke<string>("concept_handoff", { sourceDir, targetRepoDir, slug });
};

export interface WorktreeInfo {
  worktreeDir: string;
  branch: string;
}

export const gitWorktreeAdd = async (dir: string, branchName?: string): Promise<WorktreeInfo> => {
  if (!isTauri()) throw new Error("Git worktree memerlukan aplikasi desktop Tauri");
  return invoke<WorktreeInfo>("git_worktree_add", { dir, branchName: branchName ?? null });
};

export const gitWorktreeRemove = async (
  dir: string,
  worktreeDir: string,
  force = false,
): Promise<void> => {
  if (!isTauri()) return;
  return invoke<void>("git_worktree_remove", { dir, worktreeDir, force });
};
