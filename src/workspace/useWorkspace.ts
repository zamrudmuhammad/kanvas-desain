import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  attachFile,
  cancelAgent,
  draftCreate,
  folderAdd,
  folderClone,
  folderCreate,
  folderForget,
  folderProjects,
  listenAgent,
  projectRemove,
  runAgent,
} from "../agent";
import type { ChatAction, QuestionsItem } from "../chat/model";
import { applyUsage, EMPTY_USAGE, type UsageStats } from "../chat/usage";
import {
  DEFAULT_EFFORT,
  DEFAULT_PERMISSION,
  modelInfo,
  type Effort,
  type ModelId,
  type Permission,
} from "../models";
import { CLAUDE, DEFAULT_SELECTION, type Selection } from "../providers";
import {
  loadWorkspace,
  makeDraft,
  makeSession,
  projectIsRunning,
  runningSessionId,
  saveWorkspace,
  sessionsOf,
  workspaceReducer,
  type FolderInfo,
} from "./store";

export function useWorkspace() {
  const [ws, dispatch] = useReducer(workspaceReducer, undefined, loadWorkspace);
  const latest = useRef(ws);
  latest.current = ws;
  /** runId -> session id, for routing agent events. */
  const runs = useRef(new Map<string, string>());
  /** Usage, keyed by session. */
  const [usage, setUsage] = useState<Record<string, UsageStats>>({});
  /** Attachments, keyed by project. */
  const [attachments, setAttachments] = useState<Record<string, string[]>>({});
  const [selection, setSelection] = useState<Selection>(DEFAULT_SELECTION);
  const [effort, setEffort] = useState<Effort>(DEFAULT_EFFORT);
  const [permission, setPermission] = useState<Permission>(DEFAULT_PERMISSION);

  /** Mirror the root folder and added folders on disk into the sidebar. */
  const syncFolders = useCallback(async (): Promise<FolderInfo[]> => {
    const entries = await folderProjects();
    const folders = entries.map((entry) => ({
      dir: entry.dir,
      name: entry.name,
      external: entry.external,
    }));
    dispatch({ type: "syncFolders", folders });
    return folders;
  }, []);

  useEffect(() => {
    syncFolders().catch(() => undefined);
  }, [syncFolders]);

  const activeProjectId = ws.active;
  const activeSessionId = activeProjectId !== null ? (ws.current[activeProjectId] ?? null) : null;
  const activeSession = activeSessionId !== null ? (ws.sessions[activeSessionId] ?? null) : null;

  useEffect(() => {
    saveWorkspace(ws);
  }, [ws]);

  /** A project always has a session to show. */
  useEffect(() => {
    if (activeProjectId !== null && activeSessionId === null) {
      dispatch({ type: "createSession", session: makeSession(activeProjectId) });
    }
  }, [activeProjectId, activeSessionId]);

  useEffect(() => {
    let alive = true;
    let off: (() => void) | undefined;
    listenAgent(
      (envelope) => {
        const sessionId = runs.current.get(envelope.runId);
        if (sessionId === undefined) return;
        dispatch({
          type: "chat",
          id: sessionId,
          action: { type: "agent", runId: envelope.runId, event: envelope.event, at: Date.now() },
        });
        setUsage((prev) => ({
          ...prev,
          [sessionId]: applyUsage(prev[sessionId] ?? EMPTY_USAGE, envelope.event),
        }));
      },
      (done) => {
        const sessionId = runs.current.get(done.runId);
        runs.current.delete(done.runId);
        if (sessionId === undefined) return;
        dispatch({
          type: "chat",
          id: sessionId,
          action: {
            type: "done",
            runId: done.runId,
            ok: done.ok,
            stderr: done.stderr,
            at: Date.now(),
          },
        });
      },
    ).then((unlisten) => {
      if (alive) off = unlisten;
      else unlisten();
    });
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  const chatActive = useCallback((action: ChatAction) => {
    const current = latest.current;
    const id = current.active !== null ? current.current[current.active] : undefined;
    if (id !== undefined) dispatch({ type: "chat", id, action });
  }, []);

  const send = useCallback(
    async (text: string, contextInfo?: string) => {
      const current = latest.current;
      const sessionId = current.active !== null ? current.current[current.active] : undefined;
      const session = sessionId !== undefined ? current.sessions[sessionId] : undefined;
      const project = session ? current.projects[session.projectId] : undefined;
      const prompt = text.trim();
      if (
        !session ||
        !project ||
        prompt === "" ||
        session.chat.runId !== null ||
        runs.current.size > 0
      ) {
        return;
      }
      if (selection.provider !== CLAUDE) {
        const blockedRun = crypto.randomUUID();
        dispatch({
          type: "chat",
          id: session.id,
          action: { type: "send", runId: blockedRun, text: prompt, at: Date.now() },
        });
        dispatch({
          type: "chat",
          id: session.id,
          action: {
            type: "done",
            runId: blockedRun,
            ok: false,
            stderr: "Penyedia yang dipilih belum punya runner di Kanvas. Pilih model Claude untuk mengirim pesan.",
            at: Date.now(),
          },
        });
        return;
      }
      const runId = crypto.randomUUID();
      const files = attachments[project.id] ?? [];
      const parts: string[] = [];
      if (contextInfo && contextInfo.trim() !== "") parts.push(contextInfo.trim());
      if (files.length > 0) {
        parts.push(`Berkas terlampir di folder proyek (baca dengan alat Read): ${files.join(", ")}`);
      }
      parts.push(prompt);
      const outgoing = parts.join("\n\n");
      runs.current.set(runId, session.id);
      dispatch({
        type: "chat",
        id: session.id,
        action: { type: "send", runId, text: prompt, at: Date.now() },
      });
      setAttachments((prev) => ({ ...prev, [project.id]: [] }));
      try {
        await runAgent({
          runId,
          projectDir: project.dir,
          sessionId: session.sessionId,
          resume: session.started,
          model: selection.model as ModelId,
          effort: modelInfo(selection.model as ModelId).effort ? effort : null,
          permission,
          prompt: outgoing,
        });
        dispatch({ type: "started", id: session.id });
      } catch (error) {
        runs.current.delete(runId);
        dispatch({
          type: "chat",
          id: session.id,
          action: { type: "done", runId, ok: false, stderr: String(error), at: Date.now() },
        });
      }
    },
    [attachments, selection, effort, permission],
  );

  /** Sidebar "Draft baru": a draft in the app store, with its first session. */
  const createDraft = useCallback(async () => {
    const dir = await draftCreate();
    dispatch({
      type: "createProject",
      project: makeDraft(dir),
      session: makeSession(dir),
    });
  }, []);

  /** Chat "+": a new session in the active project. Without one, a new draft. */
  const newSession = useCallback(async () => {
    const projectId = latest.current.active;
    if (projectId === null) {
      await createDraft();
      return;
    }
    dispatch({ type: "createSession", session: makeSession(projectId) });
  }, [createDraft]);

  /** Show a folder project that now exists on disk: sync, then open it with a session. */
  const showFolder = useCallback(
    async (dir: string) => {
      const folders = await syncFolders();
      if (!folders.some((folder) => folder.dir === dir)) return;
      dispatch({ type: "createSession", session: makeSession(dir) });
      dispatch({ type: "openProject", id: dir });
    },
    [syncFolders],
  );

  /** Existing: add a folder from elsewhere on disk. Its files stay where they are. */
  const addFolder = useCallback(
    async (dir: string) => {
      const added = await folderAdd(dir);
      await showFolder(added.dir);
    },
    [showFolder],
  );

  /** New folder in the root. Throws with the Rust message if the name is taken. */
  const createFolder = useCallback(
    async (name: string) => {
      const created = await folderCreate(name);
      await showFolder(created.dir);
    },
    [showFolder],
  );

  /** Clone: a Git repo into the root. Throws with the Git message on failure. */
  const cloneFolder = useCallback(
    async (url: string, name: string) => {
      const cloned = await folderClone(url, name.trim() === "" ? null : name.trim());
      await showFolder(cloned.dir);
    },
    [showFolder],
  );

  const openFile = useCallback((projectId: string) => {
    dispatch({ type: "openProject", id: projectId });
  }, []);

  const closeFile = useCallback((projectId: string) => {
    dispatch({ type: "closeProject", id: projectId });
  }, []);

  /**
   * Remove a project from the app. Draft and root folders go to the Trash.
   * Added folders are only removed from the list; their files stay on disk.
   */
  const removeProject = useCallback(
    async (projectId: string) => {
      const current = latest.current;
      if (projectIsRunning(current, projectId)) {
        throw new Error("Proyek ini sedang dijalankan agen. Hentikan dulu.");
      }
      const project = current.projects[projectId];
      if (!project) return;
      if (project.external) {
        await folderForget(project.dir);
      } else {
        await projectRemove(project.dir);
      }
      dispatch({ type: "removeProject", id: projectId });
      if (project.source === "folder") await syncFolders();
    },
    [syncFolders],
  );

  const selectSession = useCallback((sessionId: string) => {
    dispatch({ type: "selectSession", sessionId });
  }, []);

  const attach = useCallback(async (files: File[]): Promise<string[]> => {
    const current = latest.current;
    const project = current.active !== null ? current.projects[current.active] : undefined;
    if (!project) return [];
    const stored: string[] = [];
    for (const file of files) {
      try {
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
        const name = await attachFile(project.dir, file.name, bytes);
        stored.push(name);
        setAttachments((prev) => ({
          ...prev,
          [project.id]: [...(prev[project.id] ?? []), name],
        }));
      } catch (error) {
        window.alert(`Gagal melampirkan ${file.name}: ${String(error)}`);
      }
    }
    return stored;
  }, []);

  const detach = useCallback((name: string) => {
    const projectId = latest.current.active;
    if (projectId === null) return;
    setAttachments((prev) => ({
      ...prev,
      [projectId]: (prev[projectId] ?? []).filter((item) => item !== name),
    }));
  }, []);

  const answer = useCallback(
    (itemId: string, questionId: string, value: string) => {
      chatActive({ type: "answer", itemId, questionId, value });
    },
    [chatActive],
  );

  const submitAnswers = useCallback(
    (item: QuestionsItem) => {
      const lines = item.questions.map(
        (question, index) =>
          `${index + 1}. ${question.question}: ${item.answers[question.id] ?? ""}`,
      );
      chatActive({ type: "resolve", itemId: item.id, status: "answered" });
      void send(`Jawaban saya:\n${lines.join("\n")}`);
    },
    [chatActive, send],
  );

  const skipQuestions = useCallback(
    (itemId: string) => {
      chatActive({ type: "resolve", itemId, status: "skipped" });
      void send("Lewati pertanyaan. Lanjutkan dengan asumsi yang wajar dan tulis index.html.");
    },
    [chatActive, send],
  );

  const stop = useCallback(() => {
    const current = latest.current;
    const id = runningSessionId(current);
    if (id === null) return;
    const runId = current.sessions[id].chat.runId;
    if (runId === null) return;
    runs.current.delete(runId);
    dispatch({ type: "chat", id, action: { type: "cancel", runId, at: Date.now() } });
    void cancelAgent();
  }, []);

  const runningId = runningSessionId(ws);

  return {
    workspace: ws,
    activeProject: activeProjectId !== null ? (ws.projects[activeProjectId] ?? null) : null,
    activeSession,
    sessionsOfActive: activeProjectId !== null ? sessionsOf(ws, activeProjectId) : [],
    running: activeSession !== null && activeSession.chat.runId !== null,
    blocked: runningId !== null && runningId !== activeSessionId,
    usage: activeSessionId !== null ? (usage[activeSessionId] ?? EMPTY_USAGE) : EMPTY_USAGE,
    attachments: activeProjectId !== null ? (attachments[activeProjectId] ?? []) : [],
    selection,
    setSelection,
    effort,
    setEffort,
    permission,
    setPermission,
    createDraft,
    createFolder,
    addFolder,
    cloneFolder,
    newSession,
    openFile,
    closeFile,
    removeProject,
    selectSession,
    send,
    stop,
    answer,
    submitAnswers,
    skipQuestions,
    attach,
    detach,
  };
}
