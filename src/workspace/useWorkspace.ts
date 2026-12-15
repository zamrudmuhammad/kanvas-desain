import { prepareAsset } from "../chat/assetPrep";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  attachFile,
  saveAsset,
  cancelAgent,
  draftCreate,
  folderAdd,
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

export interface QueuedMessage {
  id: string;
  text: string;
  contextInfo?: string;
  attachments: string[];
  at: number;
}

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
  const [queuedBySession, setQueuedBySession] = useState<Record<string, QueuedMessage[]>>({});
  const [agentScope, setAgentScope] = useState<"concept" | "repo">("concept");
  const queueRef = useRef<Record<string, QueuedMessage[]>>({});
  const lastAttemptRef = useRef<
    Record<string, { text: string; contextInfo?: string; attachments: string[] }>
  >({});
  const executePromptRef = useRef<
    (
      sessionId: string,
      text: string,
      contextInfo?: string,
      explicitAttachments?: string[],
    ) => Promise<void>
  >(async () => undefined);
  const [selection, setSelection] = useState<Selection>(DEFAULT_SELECTION);
  const [effort, setEffort] = useState<Effort>(DEFAULT_EFFORT);
  const [permission, setPermission] = useState<Permission>(DEFAULT_PERMISSION);

  /** Mirror the root folder and added folders on disk into the sidebar. */
  const syncFolders = useCallback(async (): Promise<FolderInfo[]> => {
    const entries = await folderProjects();
    const folders = entries.map((entry) => ({
      dir: entry.dir,
      repoDir: entry.repoDir,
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
        // Guard: only advance the queue when the run succeeded. On provider/runner errors, keep all queued items intact.
        if (done.ok) {
          const pending = queueRef.current[sessionId] ?? [];
          if (pending.length > 0) {
            const [nextItem, ...rest] = pending;
            queueRef.current = { ...queueRef.current, [sessionId]: rest };
            setQueuedBySession((prev) => ({ ...prev, [sessionId]: rest }));
            void executePromptRef.current(
              sessionId,
              nextItem.text,
              nextItem.contextInfo,
              nextItem.attachments,
            );
          }
        }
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

  const executePrompt = useCallback(
    async (
      sessionId: string,
      text: string,
      contextInfo?: string,
      explicitAttachments?: string[],
    ) => {
      const current = latest.current;
      const session = current.sessions[sessionId];
      const project = session ? current.projects[session.projectId] : undefined;
      const prompt = text.trim();
      if (!session || !project || prompt === "") return;

      const files = explicitAttachments ?? attachments[project.id] ?? [];
      lastAttemptRef.current[session.id] = { text: prompt, contextInfo, attachments: files };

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
      if (!explicitAttachments) {
        setAttachments((prev) => ({ ...prev, [project.id]: [] }));
      }
      try {
        const useRepo = project.source === "folder" && agentScope === "repo";
        const targetDir = useRepo ? (session.worktreeDir ?? project.repoDir ?? project.dir) : project.dir;
        await runAgent({
          runId,
          projectDir: targetDir,
          sessionId: session.sessionId,
          resume: session.started,
          model: selection.model as ModelId,
          effort: modelInfo(selection.model as ModelId).effort ? effort : null,
          permission,
          prompt: outgoing,
          scope: useRepo ? "repo" : "concept",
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
    [attachments, selection, effort, permission, agentScope],
  );

  useEffect(() => {
    executePromptRef.current = executePrompt;
  }, [executePrompt]);

  const send = useCallback(
    async (text: string, contextInfo?: string) => {
      const current = latest.current;
      const sessionId = current.active !== null ? current.current[current.active] : undefined;
      const session = sessionId !== undefined ? current.sessions[sessionId] : undefined;
      const project = session ? current.projects[session.projectId] : undefined;
      const prompt = text.trim();
      if (!session || !project || prompt === "") return;

      if (session.chat.runId !== null || runs.current.size > 0) {
        const files = attachments[project.id] ?? [];
        const queuedItem: QueuedMessage = {
          id: crypto.randomUUID(),
          text: prompt,
          contextInfo,
          attachments: files,
          at: Date.now(),
        };
        const nextList = [...(queueRef.current[session.id] ?? []), queuedItem];
        queueRef.current = { ...queueRef.current, [session.id]: nextList };
        setQueuedBySession((prev) => ({ ...prev, [session.id]: nextList }));
        if (files.length > 0) setAttachments((prev) => ({ ...prev, [project.id]: [] }));
        return;
      }

      await executePrompt(session.id, prompt, contextInfo);
    },
    [attachments, executePrompt],
  );

  const steer = useCallback(
    async (text: string, contextInfo?: string) => {
      const current = latest.current;
      const sessionId = current.active !== null ? current.current[current.active] : undefined;
      const session = sessionId !== undefined ? current.sessions[sessionId] : undefined;
      const project = session ? current.projects[session.projectId] : undefined;
      const prompt = text.trim();
      if (!session || !project || prompt === "") return;

      const activeRunId = session.chat.runId;
      if (activeRunId !== null) {
        runs.current.delete(activeRunId);
        dispatch({ type: "chat", id: session.id, action: { type: "cancel", runId: activeRunId, at: Date.now() } });
        void cancelAgent();
      }
      await executePrompt(session.id, prompt, contextInfo);
    },
    [executePrompt],
  );

  const retryLast = useCallback(() => {
    const current = latest.current;
    const sessionId = current.active !== null ? current.current[current.active] : undefined;
    const session = sessionId !== undefined ? current.sessions[sessionId] : undefined;
    if (!session || session.chat.runId !== null || runs.current.size > 0) return;

    const lastAttempt = lastAttemptRef.current[session.id];
    if (lastAttempt) {
      void executePrompt(session.id, lastAttempt.text, lastAttempt.contextInfo, lastAttempt.attachments);
      return;
    }
    const lastUser = [...session.chat.items].reverse().find((item) => item.kind === "user");
    if (lastUser && lastUser.kind === "user") {
      void executePrompt(session.id, lastUser.text, undefined, []);
    }
  }, [executePrompt]);

  const removeQueued = useCallback((id: string) => {
    const current = latest.current;
    const sessionId = current.active !== null ? current.current[current.active] : undefined;
    if (sessionId === undefined) return;
    const nextList = (queueRef.current[sessionId] ?? []).filter((item) => item.id !== id);
    queueRef.current = { ...queueRef.current, [sessionId]: nextList };
    setQueuedBySession((prev) => ({ ...prev, [sessionId]: nextList }));
  }, []);

  const sendQueuedNow = useCallback(
    (id: string) => {
      const current = latest.current;
      const sessionId = current.active !== null ? current.current[current.active] : undefined;
      const session = sessionId !== undefined ? current.sessions[sessionId] : undefined;
      if (!session) return;
      const list = queueRef.current[session.id] ?? [];
      const target = list.find((item) => item.id === id);
      if (!target) return;
      const rest = list.filter((item) => item.id !== id);
      queueRef.current = { ...queueRef.current, [session.id]: rest };
      setQueuedBySession((prev) => ({ ...prev, [session.id]: rest }));

      const activeRunId = session.chat.runId;
      if (activeRunId !== null || runs.current.size > 0) {
        if (activeRunId !== null) {
          runs.current.delete(activeRunId);
          dispatch({
            type: "chat",
            id: session.id,
            action: { type: "cancel", runId: activeRunId, at: Date.now() },
          });
        }
        void cancelAgent();
      }
      void executePrompt(session.id, target.text, target.contextInfo, target.attachments);
    },
    [executePrompt],
  );

  /** Sidebar "New draft canvas": a draft in the app store, with its first session. */
  const createDraft = useCallback(async (folderId?: string | null) => {
    const dir = await draftCreate();
    dispatch({
      type: "createProject",
      project: makeDraft(dir, folderId),
      session: makeSession(dir),
    });
  }, []);

  const createDraftFolder = useCallback((name: string, parentId?: string | null) => {
    const clean = name.trim();
    if (!clean) return null;
    const id = `df-${crypto.randomUUID()}`;
    dispatch({
      type: "createDraftFolder",
      folder: { id, name: clean, parentId: parentId ?? null, createdAt: Date.now() },
    });
    return id;
  }, []);

  const renameDraftFolder = useCallback((id: string, name: string) => {
    dispatch({ type: "renameDraftFolder", id, name });
  }, []);

  const renameDraft = useCallback((id: string, title: string) => {
    dispatch({ type: "renameDraft", id, title });
  }, []);

  const removeDraftFolder = useCallback((id: string) => {
    dispatch({ type: "removeDraftFolder", id });
  }, []);

  const moveDraftToFolder = useCallback((id: string, folderId: string | null) => {
    dispatch({ type: "moveDraftToFolder", id, folderId });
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

  /** Keeps files the user chose in a question (photos, logos, placeholders) in the project, one tidy folder per design and per kind. */
  const saveAssets = useCallback(async (files: { file: File; role: string }[], folder: string): Promise<{ path: string; role: string }[]> => {
    const current = latest.current;
    const project = current.active !== null ? current.projects[current.active] : undefined;
    if (!project) return [];
    const saved: { path: string; role: string }[] = [];
    for (const { file, role } of files) {
      const prepared = await prepareAsset(file);
      const path = await saveAsset(project.dir, folder, role, prepared.name, prepared.blob);
      saved.push({ path, role });
    }
    return saved;
  }, []);

  const submitAnswers = useCallback(
    (item: QuestionsItem, extra?: Record<string, string>) => {
      const lines = item.questions.map(
        (question, index) =>
          `${index + 1}. ${question.question}: ${extra?.[question.id] ?? item.answers[question.id] ?? ""}`,
      );
      chatActive({ type: "resolve", itemId: item.id, status: "answered" });
      void send(`Jawaban saya:\n${lines.join("\n")}`);
    },
    [chatActive, send],
  );

  const skipQuestions = useCallback(
    (itemId: string) => {
      chatActive({ type: "resolve", itemId, status: "skipped" });
      void send(
        "Skip the questions. Go ahead with your own recommendations (the page count, the pages and the style you suggested), say the plan in a line or two, and build the design.",
      );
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

  const renameSession = useCallback((title: string) => {
    const current = latest.current;
    const projectId = current.active;
    const id = projectId !== null ? (current.current[projectId] ?? null) : null;
    if (id === null) return;
    dispatch({ type: "chat", id, action: { type: "rename", title } });
  }, []);

  const generateSessionTitle = useCallback(async () => {
    const current = latest.current;
    const projectId = current.active;
    const id = projectId !== null ? (current.current[projectId] ?? null) : null;
    if (id === null) return;
    const session = current.sessions[id];
    const project = session ? current.projects[session.projectId] : undefined;
    if (!session || !project) return;
    if (runningSessionId(current) !== null) return;

    const snippets = session.chat.items
      .filter((item) => item.kind === "user" || item.kind === "assistant")
      .slice(0, 4)
      .map((item) => `${item.kind === "user" ? "User" : "Assistant"}: ${item.text.slice(0, 220)}`)
      .join("\n");
    if (snippets === "") return;

    if (selection.provider !== CLAUDE) {
      const firstUser = session.chat.items.find((item) => item.kind === "user");
      if (firstUser) {
        const fallback = firstUser.text.split("\n")[0].trim().slice(0, 36);
        if (fallback) dispatch({ type: "chat", id, action: { type: "rename", title: fallback } });
      }
      return;
    }

    const titleRunId = crypto.randomUUID();
    let collected = "";
    let off: (() => void) | undefined;

    await new Promise<void>((resolve) => {
      const finish = () => {
        off?.();
        off = undefined;
        resolve();
      };
      const timer = window.setTimeout(finish, 15000);
      void listenAgent(
        (envelope) => {
          if (envelope.runId !== titleRunId) return;
          const ev = envelope.event as {
            type?: string;
            message?: { content?: Array<{ type?: string; text?: string }> };
            delta?: { type?: string; text?: string };
          };
          if (ev.type === "assistant" && Array.isArray(ev.message?.content)) {
            const text = ev.message.content
              .filter((b) => b.type === "text" && typeof b.text === "string")
              .map((b) => b.text)
              .join("");
            if (text) collected = text;
          } else if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
            collected += ev.delta.text;
          }
        },
        (done) => {
          if (done.runId !== titleRunId) return;
          window.clearTimeout(timer);
          finish();
        },
      ).then((unlisten) => {
        off = unlisten;
        void runAgent({
          runId: titleRunId,
          projectDir: project.dir,
          sessionId: crypto.randomUUID(),
          resume: false,
          model: selection.model as ModelId,
          effort: null,
          permission,
          prompt: `Reply ONLY with a concise 2 to 5 word title for this conversation (no quotes, no trailing period, same language as the user):\n\n${snippets}`,
        }).catch(() => {
          window.clearTimeout(timer);
          finish();
        });
      });
    });

    const cleaned = collected
      .replace(/^["'`]+|["'`]+$/g, "")
      .replace(/[.!?]+$/, "")
      .split("\n")[0]
      .trim()
      .slice(0, 48);
    if (cleaned !== "") {
      dispatch({ type: "chat", id, action: { type: "rename", title: cleaned } });
    }
  }, [selection, permission]);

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
    queued: activeSessionId !== null ? (queuedBySession[activeSessionId] ?? []) : [],
    selection,
    setSelection,
    effort,
    setEffort,
    permission,
    setPermission,
    createDraft,
    createDraftFolder,
    renameDraftFolder,
    renameDraft,
    removeDraftFolder,
    moveDraftToFolder,
    createFolder,
    addFolder,
    newSession,
    openFile,
    closeFile,
    removeProject,
    selectSession,
    renameSession,
    generateSessionTitle,
    send,
    steer,
    retryLast,
    removeQueued,
    sendQueuedNow,
    stop,
    answer,
    submitAnswers,
    saveAssets,
    skipQuestions,
    attach,
    detach,
    agentScope,
    setAgentScope,
    setSessionWorktree: useCallback((sessionId: string, worktreeDir?: string, branch?: string) => {
      dispatch({ type: "setSessionWorktree", id: sessionId, worktreeDir, branch });
    }, []),
    syncFolders,
  };
}
