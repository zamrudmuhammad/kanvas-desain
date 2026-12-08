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
}

export interface FolderEntry {
  name: string;
  dir: string;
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
        background: #f5f5f4;
        color: #1c1917;
      }
      .card {
        width: 360px;
        padding: 28px;
        border-radius: 16px;
        background: #ffffff;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.08);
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

export const claudeStatus = (): Promise<ClaudeStatus> =>
  isTauri()
    ? invoke<ClaudeStatus>("claude_status")
    : Promise.resolve({
        installed: true,
        loggedIn: true,
        authMethod: "browser-preview",
        email: "preview@localhost",
        orgName: null,
        subscriptionType: "Browser Preview",
        binaryPath: null,
      });

export const setClaudePath = (path: string | null): Promise<void> =>
  isTauri() ? invoke<void>("claude_set_path", { path }) : Promise.resolve();

export const installClaude = (): Promise<void> =>
  isTauri() ? invoke<void>("claude_install") : Promise.resolve();

export const runAgent = (request: RunRequest): Promise<void> => {
  if (isTauri()) return invoke<void>("agent_run", { request });
  queueMicrotask(() => {
    const notice: AgentDone = {
      runId: request.runId,
      ok: false,
      stderr: "Mode browser preview: jalankan aplikasi Tauri (npm run tauri dev) untuk menjalankan Claude CLI.",
    };
    browserDoneListeners.forEach((listener) => listener(notice));
  });
  return Promise.resolve();
};

export const cancelAgent = (): Promise<void> =>
  isTauri() ? invoke<void>("agent_cancel") : Promise.resolve();

export const readProjectHtml = (projectDir: string, page: string): Promise<string | null> =>
  isTauri()
    ? invoke<string | null>("project_html", { projectDir, page })
    : Promise.resolve(browserPages.get(projectDir)?.[page] ?? null);

export const projectPages = (dir: string): Promise<string[]> =>
  isTauri()
    ? invoke<string[]>("project_pages", { dir })
    : Promise.resolve(Object.keys(browserPages.get(dir) ?? {}));

export const watchProject = (dir: string): Promise<void> =>
  isTauri() ? invoke<void>("watch_project", { dir }) : Promise.resolve();

export const attachFile = (projectDir: string, name: string, data: number[]): Promise<string> =>
  isTauri() ? invoke<string>("project_attach", { projectDir, name, data }) : Promise.resolve(name);

export const draftCreate = (): Promise<string> => {
  if (isTauri()) return invoke<string>("draft_create");
  const dir = `/browser-preview/draft-${crypto.randomUUID().slice(0, 8)}`;
  browserPages.set(dir, { "index.html": SAMPLE_HTML });
  return Promise.resolve(dir);
};

export const folderProjects = (): Promise<FolderEntry[]> =>
  isTauri() ? invoke<FolderEntry[]>("folder_projects") : Promise.resolve([...browserFolders.values()]);

export const folderCreate = (name: string): Promise<FolderEntry> => {
  if (isTauri()) return invoke<FolderEntry>("folder_create", { name });
  const entry: FolderEntry = {
    name,
    dir: `/browser-preview/${name}`,
    hasIndex: true,
    external: false,
  };
  browserFolders.set(entry.dir, entry);
  browserPages.set(entry.dir, { "index.html": SAMPLE_HTML });
  return Promise.resolve(entry);
};

export const folderAdd = (dir: string): Promise<FolderEntry> => {
  if (isTauri()) return invoke<FolderEntry>("folder_add", { dir });
  const name = dir.split("/").filter(Boolean).pop() ?? "folder";
  const entry: FolderEntry = { name, dir, hasIndex: true, external: true };
  browserFolders.set(dir, entry);
  browserPages.set(dir, { "index.html": SAMPLE_HTML });
  return Promise.resolve(entry);
};

export const folderClone = (url: string, name: string | null): Promise<FolderEntry> => {
  if (isTauri()) return invoke<FolderEntry>("folder_clone", { url, name });
  const folderName =
    name?.trim() || url.split("/").pop()?.replace(/\.git$/, "") || "cloned-preview";
  return folderCreate(folderName);
};

export const folderForget = (dir: string): Promise<void> => {
  if (isTauri()) return invoke<void>("folder_forget", { dir });
  browserFolders.delete(dir);
  return Promise.resolve();
};

export const projectRemove = (dir: string): Promise<void> => {
  if (isTauri()) return invoke<void>("project_remove", { dir });
  browserFolders.delete(dir);
  browserPages.delete(dir);
  return Promise.resolve();
};

export const projectReveal = (dir: string, page: string): Promise<void> =>
  isTauri() ? invoke<void>("project_reveal", { dir, page }) : Promise.resolve();

export const pageCreate = (dir: string): Promise<string> => {
  if (isTauri()) return invoke<string>("project_page_create", { dir });
  const pages = browserPages.get(dir) ?? {};
  let index = Object.keys(pages).length + 1;
  let filename = `page-${index}.html`;
  while (filename in pages) {
    index += 1;
    filename = `page-${index}.html`;
  }
  browserPages.set(dir, { ...pages, [filename]: SAMPLE_HTML });
  return Promise.resolve(filename);
};

export async function listenProjectChanged(
  projectDir: string,
  onChange: () => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<string>("project-changed", (event) => {
    if (event.payload === projectDir) onChange();
  });
}

export async function listenAgent(
  onEvent: (envelope: AgentEnvelope) => void,
  onDone: (done: AgentDone) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) {
    browserDoneListeners.add(onDone);
    return () => {
      browserDoneListeners.delete(onDone);
    };
  }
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
