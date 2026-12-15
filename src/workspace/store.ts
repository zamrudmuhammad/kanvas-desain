import { chatReducer, initialChat, type ChatAction, type ChatState } from "../chat/model";

export const DEFAULT_TITLE = "New canvas";

export type Source = "draft" | "folder";

/**
 * Migrate legacy `/_design-concept` and `/_concepts` project paths to `/_canvas` so existing chats, frames, and trust settings survive the folder rename.
 */
export function migrateConceptPath(path: string): string {
  return path.replace(/([\\/])(?:_design-concept|_concepts)(?=$|[\\/])/, "$1_canvas");
}

/**
 * A design project, shown in the sidebar and as a tab.
 * `id` is the absolute folder path, so concepts and projects share one key.
 * Concepts live in the app store; projects live in the root folder or user-added repo on disk.
 */
export interface DraftFolder {
  id: string;
  name: string;
  parentId?: string | null;
  createdAt: number;
}

export interface Project {
  id: string;
  dir: string;
  /** Root repository/project folder on disk (same as `dir` unless `dir` is `_concepts`). */
  repoDir?: string;
  title: string;
  source: Source;
  external: boolean;
  folderId?: string | null;
  updatedAt: number;
}

/** An agent session inside a project. Listed in the chat panel's history. */
export interface Session {
  id: string;
  projectId: string;
  sessionId: string;
  started: boolean;
  worktreeDir?: string;
  branch?: string;
  chat: ChatState;
  updatedAt: number;
}

export interface FolderInfo {
  dir: string;
  repoDir?: string;
  name: string;
  external: boolean;
}

export interface Workspace {
  projects: Record<string, Project>;
  projectOrder: string[];
  draftFolders?: Record<string, DraftFolder>;
  sessions: Record<string, Session>;
  /** Open tabs: project ids. */
  open: string[];
  /** Active project. */
  active: string | null;
  /** Active session per project. */
  current: Record<string, string>;
}

export type WorkspaceAction =
  | { type: "createProject"; project: Project; session: Session }
  | { type: "createSession"; session: Session }
  | { type: "openProject"; id: string }
  | { type: "closeProject"; id: string }
  | { type: "removeProject"; id: string }
  | { type: "createDraftFolder"; folder: DraftFolder }
  | { type: "renameDraftFolder"; id: string; name: string }
  | { type: "renameDraft"; id: string; title: string }
  | { type: "removeDraftFolder"; id: string }
  | { type: "moveDraftToFolder"; id: string; folderId: string | null }
  | { type: "syncFolders"; folders: FolderInfo[] }
  | { type: "selectSession"; sessionId: string }
  | { type: "setSessionWorktree"; id: string; worktreeDir?: string; branch?: string }
  | { type: "started"; id: string }
  | { type: "chat"; id: string; action: ChatAction };

const STORAGE_KEY = "kanvas.workspace.v4";

export const EMPTY_WORKSPACE: Workspace = {
  projects: {},
  projectOrder: [],
  draftFolders: {},
  sessions: {},
  open: [],
  active: null,
  current: {},
};

export function makeDraft(dir: string, folderId?: string | null): Project {
  return {
    id: dir,
    dir,
    title: DEFAULT_TITLE,
    source: "draft",
    external: false,
    folderId: folderId ?? null,
    updatedAt: Date.now(),
  };
}

export function makeSession(projectId: string): Session {
  return {
    id: crypto.randomUUID(),
    projectId,
    sessionId: crypto.randomUUID(),
    started: false,
    chat: initialChat,
    updatedAt: Date.now(),
  };
}

/** Sessions of one project, most recent first. */
export function sessionsOf(state: Workspace, projectId: string): Session[] {
  return Object.values(state.sessions)
    .filter((session) => session.projectId === projectId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function runningSessionId(state: Workspace): string | null {
  return Object.values(state.sessions).find((session) => session.chat.runId !== null)?.id ?? null;
}

export function projectIsRunning(state: Workspace, projectId: string): boolean {
  return sessionsOf(state, projectId).some((session) => session.chat.runId !== null);
}

function withSession(state: Workspace, session: Session): Workspace {
  return { ...state, sessions: { ...state.sessions, [session.id]: session } };
}

function dropProject(state: Workspace, id: string): Workspace {
  const index = state.open.indexOf(id);
  const open = state.open.filter((item) => item !== id);
  const active = state.active === id ? (open[index] ?? open[index - 1] ?? null) : state.active;
  return {
    ...state,
    projects: Object.fromEntries(Object.entries(state.projects).filter(([key]) => key !== id)),
    projectOrder: state.projectOrder.filter((item) => item !== id),
    sessions: Object.fromEntries(
      Object.entries(state.sessions).filter(([, session]) => session.projectId !== id),
    ),
    open,
    active,
    current: Object.fromEntries(Object.entries(state.current).filter(([key]) => key !== id)),
  };
}

export function workspaceReducer(state: Workspace, action: WorkspaceAction): Workspace {
  switch (action.type) {
    case "createProject":
      return {
        ...state,
        projects: { ...state.projects, [action.project.id]: action.project },
        projectOrder: [action.project.id, ...state.projectOrder],
        sessions: { ...state.sessions, [action.session.id]: action.session },
        open: [...state.open, action.project.id],
        active: action.project.id,
        current: { ...state.current, [action.project.id]: action.session.id },
      };
    case "createSession": {
      const session = action.session;
      if (!state.projects[session.projectId]) return state;
      return {
        ...withSession(state, session),
        current: { ...state.current, [session.projectId]: session.id },
      };
    }
    case "openProject": {
      if (!state.projects[action.id]) return state;
      const open = state.open.includes(action.id) ? state.open : [...state.open, action.id];
      return { ...state, open, active: action.id };
    }
    case "closeProject": {
      const index = state.open.indexOf(action.id);
      if (index < 0) return state;
      const open = state.open.filter((id) => id !== action.id);
      const active =
        state.active === action.id ? (open[index] ?? open[index - 1] ?? null) : state.active;
      return { ...state, open, active };
    }
    case "removeProject":
      if (!state.projects[action.id]) return state;
      return dropProject(state, action.id);
    case "createDraftFolder": {
      const folders = state.draftFolders ?? {};
      return {
        ...state,
        draftFolders: { ...folders, [action.folder.id]: action.folder },
      };
    }
    case "renameDraftFolder": {
      const folders = state.draftFolders ?? {};
      const target = folders[action.id];
      const nextName = action.name.trim();
      if (!target || !nextName) return state;
      return {
        ...state,
        draftFolders: { ...folders, [action.id]: { ...target, name: nextName } },
      };
    }
    case "renameDraft": {
      const project = state.projects[action.id];
      const title = action.title.trim();
      if (!project || project.source !== "draft" || !title || title === project.title) return state;
      return {
        ...state,
        projects: { ...state.projects, [action.id]: { ...project, title, updatedAt: Date.now() } },
      };
    }
    case "removeDraftFolder": {
      const folders = { ...(state.draftFolders ?? {}) };
      const target = folders[action.id];
      if (!target) return state;
      const fallbackParent = target.parentId ?? null;
      delete folders[action.id];
      for (const [fid, f] of Object.entries(folders)) {
        if (f.parentId === action.id) folders[fid] = { ...f, parentId: fallbackParent };
      }
      const projects = { ...state.projects };
      for (const [pid, p] of Object.entries(projects)) {
        if (p.source === "draft" && p.folderId === action.id) {
          projects[pid] = { ...p, folderId: fallbackParent };
        }
      }
      return { ...state, draftFolders: folders, projects };
    }
    case "moveDraftToFolder": {
      const project = state.projects[action.id];
      if (!project || project.source !== "draft") return state;
      return {
        ...state,
        projects: { ...state.projects, [action.id]: { ...project, folderId: action.folderId } },
      };
    }
    case "syncFolders": {
      const wanted = new Set(action.folders.map((folder) => folder.dir));
      const projects = { ...state.projects };
      for (const folder of action.folders) {
        const existing = projects[folder.dir];
        if (existing) {
          projects[folder.dir] = {
            ...existing,
            repoDir: folder.repoDir ?? existing.repoDir ?? folder.dir,
            title: folder.name,
            external: folder.external,
          };
        } else {
          projects[folder.dir] = {
            id: folder.dir,
            dir: folder.dir,
            repoDir: folder.repoDir ?? folder.dir,
            title: folder.name,
            external: folder.external,
            source: "folder",
            updatedAt: 0,
          };
        }
      }
      let next: Workspace = { ...state, projects };
      for (const project of Object.values(state.projects)) {
        if (project.source === "folder" && !wanted.has(project.dir)) {
          next = dropProject(next, project.id);
        }
      }
      const projectOrder = [
        ...new Set([...next.projectOrder, ...action.folders.map((folder) => folder.dir)]),
      ].filter((id) => next.projects[id]);
      return { ...next, projectOrder };
    }
    case "selectSession": {
      const session = state.sessions[action.sessionId];
      if (!session) return state;
      const open = state.open.includes(session.projectId)
        ? state.open
        : [...state.open, session.projectId];
      return {
        ...state,
        active: session.projectId,
        open,
        current: { ...state.current, [session.projectId]: session.id },
      };
    }
    case "started": {
      const session = state.sessions[action.id];
      if (!session || session.started) return state;
      return withSession(state, { ...session, started: true });
    }
    case "setSessionWorktree": {
      const session = state.sessions[action.id];
      if (!session) return state;
      return withSession(state, {
        ...session,
        worktreeDir: action.worktreeDir,
        branch: action.branch,
        updatedAt: Date.now(),
      });
    }
    case "chat": {
      const session = state.sessions[action.id];
      if (!session) return state;
      const chat = chatReducer(session.chat, action.action);
      if (chat === session.chat) return state;
      const next = withSession(state, { ...session, chat, updatedAt: Date.now() });
      if (action.action.type !== "send") return next;
      const project = state.projects[session.projectId];
      if (!project) return next;
      const title = project.title === DEFAULT_TITLE ? chat.title : project.title;
      return {
        ...next,
        projects: {
          ...next.projects,
          [project.id]: { ...project, title, updatedAt: Date.now() },
        },
        projectOrder: [project.id, ...state.projectOrder.filter((id) => id !== project.id)],
      };
    }
  }
}

export function loadWorkspace(): Workspace {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return EMPTY_WORKSPACE;
  try {
    const saved = JSON.parse(raw) as Partial<Workspace>;
    const projects: Record<string, Project> = {};
    for (const [key, project] of Object.entries(saved.projects ?? {})) {
      const nextId = migrateConceptPath(project.id ?? key);
      const nextDir = migrateConceptPath(project.dir ?? key);
      projects[nextId] = { ...project, id: nextId, dir: nextDir };
    }
    const sessions: Record<string, Session> = {};
    for (const [id, session] of Object.entries(saved.sessions ?? {})) {
      const projectId = migrateConceptPath(session.projectId);
      if (!projects[projectId]) continue;
      sessions[id] = { ...session, projectId, chat: { ...session.chat, runId: null } };
    }
    const projectOrder = [
      ...new Set([
        ...(saved.projectOrder ?? []).map(migrateConceptPath),
        ...Object.keys(projects),
      ]),
    ].filter((id) => projects[id]);
    const open = [...new Set((saved.open ?? []).map(migrateConceptPath))].filter((id) => projects[id]);
    const current: Record<string, string> = {};
    for (const [projectId, sessionId] of Object.entries(saved.current ?? {})) {
      const nextProjectId = migrateConceptPath(projectId);
      if (sessions[sessionId]?.projectId === nextProjectId) current[nextProjectId] = sessionId;
    }
    const savedActive = saved.active ? migrateConceptPath(saved.active) : null;
    const active = savedActive && projects[savedActive] ? savedActive : (open[0] ?? null);
    const draftFolders = saved.draftFolders ?? {};
    return { projects, projectOrder, draftFolders, sessions, open, active, current };
  } catch {
    return EMPTY_WORKSPACE;
  }
}

export function saveWorkspace(state: Workspace): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}
