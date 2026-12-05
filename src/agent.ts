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

export const claudeStatus = () => invoke<ClaudeStatus>("claude_status");
export const setClaudePath = (path: string | null) => invoke<void>("claude_set_path", { path });
export const installClaude = () => invoke<void>("claude_install");
export const runAgent = (request: RunRequest) => invoke<void>("agent_run", { ...request });
export const cancelAgent = () => invoke<void>("agent_cancel");
export const readProjectHtml = (projectDir: string, page: string) =>
  invoke<string | null>("project_html", { projectDir, page });
export const projectPages = (dir: string) => invoke<string[]>("project_pages", { dir });
export const watchProject = (dir: string) => invoke<void>("watch_project", { dir });
export const attachFile = (projectDir: string, name: string, data: number[]) =>
  invoke<string>("project_attach", { projectDir, name, data });
export const draftCreate = () => invoke<string>("draft_create");
export const folderProjects = () => invoke<FolderEntry[]>("folder_projects");
export const folderCreate = (name: string) => invoke<FolderEntry>("folder_create", { name });
export const folderAdd = (dir: string) => invoke<FolderEntry>("folder_add", { dir });
export const folderClone = (url: string, name: string | null) =>
  invoke<FolderEntry>("folder_clone", { url, name });
export const folderForget = (dir: string) => invoke<void>("folder_forget", { dir });
export const projectRemove = (dir: string) => invoke<void>("project_remove", { dir });
export const projectReveal = (dir: string, page: string) => invoke<void>("project_reveal", { dir, page });
export const pageCreate = (dir: string) => invoke<string>("project_page_create", { dir });

export async function listenAgent(
  onEvent: (envelope: AgentEnvelope) => void,
  onDone: (done: AgentDone) => void,
): Promise<UnlistenFn> {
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
