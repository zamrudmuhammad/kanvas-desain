import { useEffect, useMemo, useRef, useState } from "react";
import { claudeStatus, installClaude, isTauri, listenAgent, listenProjectChanged, pageCreate, readDesignSceneFile, setClaudePath, writeDesignSceneFile, type ClaudeStatus } from "./agent";
import { AccountMenu, type ThemeChoice } from "./account/AccountMenu";
import { AnnotateOverlay, type AnnotateResult } from "./annotate/AnnotateOverlay";
import { ChatPane, type SessionItem } from "./chat/ChatPane";
import type { SelectedFrameInfo } from "./chat/Composer";
import { Canvas, type CanvasHandle } from "./preview/Canvas";
import { usePreview } from "./preview/usePreview";
import { AddProjectDialog } from "./shell/AddProjectDialog";
import { TrustWorkspaceDialog } from "./shell/TrustWorkspaceDialog";
import { Sidebar, type SidebarItem } from "./shell/Sidebar";
import { TabStrip, type TabInfo } from "./shell/TabStrip";
import { projectIsRunning, sessionsOf, type Workspace } from "./workspace/store";
import { useWorkspace } from "./workspace/useWorkspace";
import { ChatResizer } from "./chat/ChatResizer";
import { useFrames } from "./preview/useFrames";
import { CLAUDE_PROVIDER, loadProviders, saveProviders, type Provider } from "./providers";
import { layoutFrames } from "./preview/frames";
import { WebStudio } from "./preview/WebStudio";
import { DesignCanvasLayer } from "./design/DesignCanvasLayer";
import { DesignDock } from "./design/DesignDock";
import { DesignToolbar } from "./design/DesignToolbar";
import { extractStreamingDesignScene } from "./design/streamParser";
import {
  cloneSelectedPayload,
  createSampleDesignFrame,
  deleteSelectedItems,
  EMPTY_SCENE,
  loadDesignScene,
  nudgeSelectedItems,
  pastePayload,
  reorderSelectedItems,
  saveDesignScene,
  type DesignScene,
  type DesignSelection,
  type DesignTool,
} from "./design/scene";

type CanvasMode = "frame" | "live";

const THEME_KEY = "kanvas.theme";
const CANVAS_MODE_KEY = "kanvas.mode";
const CHAT_SIDE_KEY = "kanvas.chatSide";
const TRUSTED_KEY = "kanvas.trustedWorkspaces.v1";

function loadTrustedDirs(): string[] {
  try {
    const raw = localStorage.getItem(TRUSTED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}
const SIDEBAR_KEY = "kanvas.sidebar";
const ROOT_NAME = "Kanvas Desain";
const CHAT_WIDTH_KEY = "kanvas.chatWidth";
const CHAT_DEFAULT = 380;
const CHAT_MIN = 320;
const CHAT_MAX = 640;
const CANVAS_MIN = 320;

function storedChatWidth(): number {
  const value = Number(localStorage.getItem(CHAT_WIDTH_KEY));
  return value >= CHAT_MIN && value <= CHAT_MAX ? value : CHAT_DEFAULT;
}

function storedTheme(): ThemeChoice {
  const value = localStorage.getItem(THEME_KEY);
  return value === "light" || value === "dark" ? value : "system";
}

function sidebarItems(
  workspace: Workspace,
  source: "draft" | "folder",
  activeId: string | null,
): SidebarItem[] {
  return workspace.projectOrder.flatMap((id) => {
    const project = workspace.projects[id];
    if (!project || project.source !== source) return [];
    return [
      {
        id,
        title: project.title,
        running: projectIsRunning(workspace, id),
        active: id === activeId,
        external: project.external,
      },
    ];
  });
}

/** Tabs: the projects that are open. */
function projectTabs(workspace: Workspace): TabInfo[] {
  return workspace.open.flatMap((id) => {
    const project = workspace.projects[id];
    if (!project) return [];
    return [{ id, title: project.title, running: projectIsRunning(workspace, id) }];
  });
}

/** Chat history: sessions of the active project. */
function sessionItems(workspace: Workspace, projectId: string): SessionItem[] {
  return sessionsOf(workspace, projectId).map((session) => ({
    id: session.id,
    title: session.chat.title,
    updatedAt: session.updatedAt,
    running: session.chat.runId !== null,
  }));
}

export default function App() {
  const w = useWorkspace();
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [annotateOpen, setAnnotateOpen] = useState(false);
  const [annotateDraft, setAnnotateDraft] = useState<{ nonce: number; text: string } | null>(null);
  const [attachThumbs, setAttachThumbs] = useState<Record<string, string>>({});
  const [addOpen, setAddOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>(storedTheme);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(
    () => localStorage.getItem(SIDEBAR_KEY) !== "0",
  );
  const [chatWidth, setChatWidth] = useState<number>(storedChatWidth);
  const [providers, setProviders] = useState<Provider[]>(loadProviders);
  const { workspace, activeProject, activeSession } = w;
  const preview = usePreview(activeProject?.dir ?? null);
  const frames = useFrames(activeProject?.dir ?? null);
  const [designScene, setDesignScene] = useState<DesignScene>(() =>
    loadDesignScene(activeProject?.dir ?? null),
  );
  const [designTool, setDesignTool] = useState<DesignTool>("select");
  const [designSelection, setDesignSelection] = useState<DesignSelection>([]);
  const [historyPast, setHistoryPast] = useState<DesignScene[]>([]);
  const [historyFuture, setHistoryFuture] = useState<DesignScene[]>([]);
  const [spacePanning, setSpacePanning] = useState(false);
  const clipboardRef = useRef<ReturnType<typeof cloneSelectedPayload> | null>(null);
  const [canvasMode, setCanvasMode] = useState<CanvasMode>(() =>
    localStorage.getItem(CANVAS_MODE_KEY) === "frame" ? "frame" : "live",
  );
  const [chatSide, setChatSide] = useState<"left" | "right">(() =>
    localStorage.getItem(CHAT_SIDE_KEY) === "right" ? "right" : "left",
  );
  const [trustedDirs, setTrustedDirs] = useState<string[]>(loadTrustedDirs);
  const [pendingTrustSend, setPendingTrustSend] = useState<{
    dir: string;
    text: string;
    contextInfo?: string;
  } | null>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const lastDiskJsonRef = useRef<string>("");
  const streamBufRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    void listenAgent(
      (envelope) => {
        if (!alive) return;
        const ev = envelope.event as {
          type?: string;
          event?: {
            type?: string;
            index?: number;
            content_block?: { type?: string; name?: string };
            delta?: { type?: string; partial_json?: string };
          };
        };
        if (ev?.type !== "stream_event" || !ev.event) return;
        const inner = ev.event;
        const key = `${envelope.runId}:${inner.index ?? 0}`;
        if (inner.type === "content_block_start" && inner.content_block?.type === "tool_use" && inner.content_block.name === "Write") {
          streamBufRef.current.set(key, "");
        } else if (inner.type === "content_block_delta" && inner.delta?.type === "input_json_delta" && typeof inner.delta.partial_json === "string") {
          const prev = streamBufRef.current.get(key);
          if (prev === undefined) return;
          const next = prev + inner.delta.partial_json;
          streamBufRef.current.set(key, next);
          const parsed = extractStreamingDesignScene(next);
          if (parsed) {
            lastDiskJsonRef.current = JSON.stringify(parsed, null, 2);
            setDesignScene(parsed);
            setCanvasMode("frame");
          }
        } else if (inner.type === "content_block_stop") {
          streamBufRef.current.delete(key);
        }
      },
      (done) => {
        for (const k of streamBufRef.current.keys()) {
          if (k.startsWith(`${done.runId}:`)) streamBufRef.current.delete(k);
        }
      },
    ).then((fn) => {
      if (alive) unlisten = fn;
      else fn();
    });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    localStorage.setItem(CANVAS_MODE_KEY, canvasMode);
  }, [canvasMode]);

  useEffect(() => {
    localStorage.setItem(CHAT_SIDE_KEY, chatSide);
  }, [chatSide]);

  useEffect(() => {
    const dir = activeProject?.dir ?? null;
    const local = loadDesignScene(dir);
    lastDiskJsonRef.current = JSON.stringify(local, null, 2);
    setDesignScene(local);
    setDesignSelection([]);
    setHistoryPast([]);
    setHistoryFuture([]);
    if (!dir) return;

    let alive = true;
    const syncFromDisk = async () => {
      try {
        const raw = await readDesignSceneFile(dir);
        if (!alive || !raw) return;
        const parsed = JSON.parse(raw) as DesignScene;
        if (!Array.isArray(parsed?.frames)) return;
        const normalized = JSON.stringify(parsed, null, 2);
        if (normalized === lastDiskJsonRef.current) return;
        lastDiskJsonRef.current = normalized;
        setDesignScene(parsed);
        saveDesignScene(dir, parsed);
      } catch {
        // Ignore malformed or missing kanvas.design.json.
      }
    };
    void syncFromDisk();

    let unlisten: (() => void) | undefined;
    void listenProjectChanged(dir, () => {
      void syncFromDisk();
    }).then((fn) => {
      if (alive) unlisten = fn;
      else fn();
    });

    return () => {
      alive = false;
      unlisten?.();
    };
  }, [activeProject?.dir]);

  useEffect(() => {
    const dir = activeProject?.dir ?? null;
    saveDesignScene(dir, designScene);
    if (!dir) return;
    const serialized = JSON.stringify(designScene, null, 2);
    if (serialized === lastDiskJsonRef.current) return;
    const timer = window.setTimeout(() => {
      lastDiskJsonRef.current = serialized;
      void writeDesignSceneFile(dir, serialized).catch(() => undefined);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [activeProject?.dir, designScene]);

  const pushHistory = () => {
    setHistoryPast((prev) => [...prev.slice(-49), structuredClone(designScene)]);
    setHistoryFuture([]);
  };

  const undoDesign = () => {
    if (historyPast.length === 0) return;
    const prev = historyPast[historyPast.length - 1];
    setHistoryPast((p) => p.slice(0, -1));
    setHistoryFuture((f) => [...f, structuredClone(designScene)]);
    setDesignScene(prev);
    setDesignSelection([]);
  };

  const redoDesign = () => {
    if (historyFuture.length === 0) return;
    const next = historyFuture[historyFuture.length - 1];
    setHistoryFuture((f) => f.slice(0, -1));
    setHistoryPast((p) => [...p, structuredClone(designScene)]);
    setDesignScene(next);
    setDesignSelection([]);
  };

  const duplicateDesignSelection = () => {
    if (designSelection.length === 0) return;
    pushHistory();
    const payload = cloneSelectedPayload(designScene, designSelection);
    const pasted = pastePayload(designScene, payload, 24);
    setDesignScene(pasted.scene);
    setDesignSelection(pasted.selection);
  };

  const deleteDesignSelection = () => {
    if (designSelection.length === 0) return;
    pushHistory();
    setDesignScene((prev) => deleteSelectedItems(prev, designSelection));
    setDesignSelection([]);
  };

  useEffect(() => {
    const isTypingTarget = (target: HTMLElement | null) =>
      Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable),
      );

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target as HTMLElement | null)) return;
      if (e.code === "Space") {
        e.preventDefault();
        setSpacePanning(true);
        return;
      }
      if (e.key === "Escape") {
        setDesignTool("select");
        setDesignSelection([]);
        setActiveKey(null);
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();

      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) redoDesign();
        else undoDesign();
        return;
      }
      if (mod && k === "y") {
        e.preventDefault();
        redoDesign();
        return;
      }
      if (mod && k === "d" && designSelection.length > 0) {
        e.preventDefault();
        duplicateDesignSelection();
        return;
      }
      if (mod && k === "c" && designSelection.length > 0) {
        e.preventDefault();
        clipboardRef.current = cloneSelectedPayload(designScene, designSelection);
        return;
      }
      if (mod && k === "v" && clipboardRef.current) {
        e.preventDefault();
        pushHistory();
        const pasted = pastePayload(designScene, clipboardRef.current, 24);
        setDesignScene(pasted.scene);
        setDesignSelection(pasted.selection);
        clipboardRef.current = cloneSelectedPayload(pasted.scene, pasted.selection);
        return;
      }
      if (mod && k === "a" && canvasMode === "frame") {
        e.preventDefault();
        setDesignSelection(designScene.frames.map((f) => ({ kind: "frame", frameId: f.id })));
        return;
      }

      if (mod || e.altKey) return;

      if (k === "v") setDesignTool("select");
      else if (k === "f") setDesignTool("frame");
      else if (k === "r") setDesignTool("rect");
      else if (k === "t") setDesignTool("text");
      else if ((e.key === "Backspace" || e.key === "Delete") && designSelection.length > 0) {
        e.preventDefault();
        deleteDesignSelection();
      } else if (e.key === "[" && designSelection.length === 1) {
        e.preventDefault();
        pushHistory();
        setDesignScene((prev) => reorderSelectedItems(prev, designSelection, -1));
      } else if (e.key === "]" && designSelection.length === 1) {
        e.preventDefault();
        pushHistory();
        setDesignScene((prev) => reorderSelectedItems(prev, designSelection, 1));
      } else if (
        designSelection.length > 0 &&
        (e.key === "ArrowLeft" ||
          e.key === "ArrowRight" ||
          e.key === "ArrowUp" ||
          e.key === "ArrowDown")
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        pushHistory();
        setDesignScene((prev) => nudgeSelectedItems(prev, designSelection, dx, dy));
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePanning(false);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [designSelection, designScene, historyPast, historyFuture, canvasMode]);

  const quickAddDesignFrame = () => {
    pushHistory();
    const rightEdge = designScene.frames.reduce(
      (max, f) => Math.max(max, f.x + f.width + 64),
      0,
    );
    const baseY = designScene.frames[0]?.y ?? 1060;
    const frame = createSampleDesignFrame(designScene.frames.length + 1, rightEdge, baseY);
    setDesignScene((prev) => ({ frames: [...prev.frames, frame] }));
    setDesignSelection([{ kind: "frame", frameId: frame.id }]);
    setDesignTool("select");
    canvas.current?.focus({ x: frame.x, y: frame.y, width: frame.width, height: frame.height });
  };
  const addProvider = (provider: Provider) => setProviders((prev) => [...prev, provider]);
  const canvas = useRef<CanvasHandle>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const placed = useMemo(() => layoutFrames(preview.pages, frames.store), [preview.pages, frames.store]);

  useEffect(() => {
    if (placed.length === 0 || designScene.frames.length === 0) return;
    const htmlBottom = placed.reduce((max, item) => Math.max(max, item.height), 900);
    const overlapsHtml = (f: { x: number; y: number; width: number; height: number }) =>
      placed.some(
        (item) =>
          f.x < item.x + item.width + 20 &&
          f.x + f.width + 20 > item.x &&
          f.y < item.height + 80 &&
          f.y + f.height + 20 > 0,
      );
    if (!designScene.frames.some(overlapsHtml)) return;
    setDesignScene((prev) => ({
      frames: prev.frames.map((f) => (overlapsHtml(f) ? { ...f, y: htmlBottom + 160 } : f)),
    }));
  }, [placed, designScene.frames]);
  const currentKey = placed.some((item) => item.key === activeKey) ? activeKey : null;
  const selectedItem = placed.find((item) => item.key === currentKey) ?? null;
  const firstDesignSel = designSelection[0] ?? null;
  const selectedDesignFrame = firstDesignSel
    ? designScene.frames.find((f) => f.id === firstDesignSel.frameId) ?? null
    : null;
  const selectedDesignChild =
    firstDesignSel?.kind === "child" && selectedDesignFrame
      ? selectedDesignFrame.children.find((c) => c.id === firstDesignSel.childId) ?? null
      : null;

  const selectedFrame: SelectedFrameInfo | null = selectedItem
    ? selectedItem.kind === "design" && selectedItem.page !== undefined
      ? {
          key: selectedItem.key,
          kind: "design",
          label: selectedItem.page,
          meta: `${selectedItem.width}×${selectedItem.height}`,
          promptInfo: `Kanvas aktif yang sedang dipilih user: ${selectedItem.page} (${selectedItem.width}×${selectedItem.height})`,
        }
      : {
          key: selectedItem.key,
          kind: "url",
          label: selectedItem.url?.url || "URL frame",
          meta: `${selectedItem.width}×${selectedItem.height}`,
          promptInfo: `URL frame aktif yang sedang dipilih user: ${selectedItem.url?.url || "(kosong)"} (${selectedItem.width}×${selectedItem.height})`,
        }
    : selectedDesignChild && selectedDesignFrame
      ? {
          key: `design-node:${selectedDesignFrame.id}:${selectedDesignChild.id}`,
          kind: "design",
          label: `${selectedDesignFrame.name} › ${selectedDesignChild.name}`,
          meta: `${Math.round(selectedDesignChild.width)}×${Math.round(selectedDesignChild.height)}`,
          promptInfo: `Elemen di dalam Design Frame "${selectedDesignFrame.name}" yang sedang dipilih user: ${selectedDesignChild.type} "${selectedDesignChild.name}" (${Math.round(selectedDesignChild.width)}×${Math.round(selectedDesignChild.height)}, x=${Math.round(selectedDesignChild.x)}, y=${Math.round(selectedDesignChild.y)}, fill ${selectedDesignChild.fill}${selectedDesignChild.type === "text" ? `, text: "${selectedDesignChild.text}"` : ""})`,
        }
      : selectedDesignFrame
        ? {
            key: `design-frame:${selectedDesignFrame.id}`,
            kind: "design",
            label: selectedDesignFrame.name,
            meta: `${Math.round(selectedDesignFrame.width)}×${Math.round(selectedDesignFrame.height)}`,
            promptInfo: `Design Frame aktif yang sedang dipilih user: "${selectedDesignFrame.name}" (${Math.round(selectedDesignFrame.width)}×${Math.round(selectedDesignFrame.height)}, fill ${selectedDesignFrame.fill}, ${selectedDesignFrame.children.length} elemen di dalamnya)`,
          }
        : null;

  const focusKey = (key: string) => {
    const target = placed.find((item) => item.key === key);
    if (!target) return;
    setActiveKey(key);
    canvas.current?.focus({ x: target.x, y: 0, width: target.width, height: target.height });
  };

  const fitAll = () => {
    if (canvasMode === "frame" && designScene.frames.length > 0) {
      const minX = Math.min(...designScene.frames.map((f) => f.x));
      const minY = Math.min(...designScene.frames.map((f) => f.y));
      const maxX = Math.max(...designScene.frames.map((f) => f.x + f.width));
      const maxY = Math.max(...designScene.frames.map((f) => f.y + f.height));
      canvas.current?.focus({ x: minX, y: minY, width: maxX - minX, height: maxY - minY });
      return;
    }
    const first = placed[0];
    const last = placed[placed.length - 1];
    if (!first || !last) return;
    const height = Math.max(...placed.map((item) => item.height));
    canvas.current?.focus({ x: first.x, y: 0, width: last.x + last.width - first.x, height });
  };

  const addBlank = async () => {
    const dir = activeProject?.dir;
    if (!dir) return;
    try {
      const name = await pageCreate(dir);
      setPendingKey(`page:${name}`);
      preview.reload();
    } catch (error) {
      window.alert(String(error));
    }
  };

  const addUrl = () => setPendingKey(`url:${frames.addUrl()}`);

  useEffect(() => {
    if (pendingKey === null || !placed.some((item) => item.key === pendingKey)) return;
    focusKey(pendingKey);
    setPendingKey(null);
  }, [pendingKey, placed]);
  // Fit the active page once per project, so a fresh open shows the whole page instead of the 60% default view.
  const fittedDir = useRef<string | null>(null);
  useEffect(() => {
    const dir = activeProject?.dir ?? null;
    if (currentKey === null || fittedDir.current === dir) return;
    fittedDir.current = dir;
    focusKey(currentKey);
  }, [currentKey, activeProject?.dir]);
  const reloadPreview = preview.reload;
  const agentRunning = w.running;

  useEffect(() => {
    if (!agentRunning) reloadPreview();
  }, [agentRunning, reloadPreview]);

  const refreshStatus = () =>
    claudeStatus()
      .then(setStatus)
      .catch(() => setStatus(null));

  useEffect(() => {
    document.documentElement.dataset.platform = navigator.userAgent.includes("Mac")
      ? "mac"
      : "other";
    document.documentElement.dataset.tauri = isTauri() ? "1" : "0";
    void refreshStatus();
  }, []);

  useEffect(() => {
    localStorage.setItem(THEME_KEY, theme);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    apply();
    if (theme !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, sidebarOpen ? "1" : "0");
  }, [sidebarOpen]);

  useEffect(() => {
    localStorage.setItem(CHAT_WIDTH_KEY, String(chatWidth));
  }, [chatWidth]);

  useEffect(() => {
    saveProviders(providers);
  }, [providers]);

  const setPath = async (path: string | null) => {
    await setClaudePath(path);
    await refreshStatus();
  };

  const install = async () => {
    await installClaude();
    await refreshStatus();
  };

  useEffect(() => {
    setAttachThumbs((prev) => {
      const stale = Object.keys(prev).filter((name) => !w.attachments.includes(name));
      if (stale.length === 0) return prev;
      const next = { ...prev };
      for (const name of stale) {
        URL.revokeObjectURL(next[name]);
        delete next[name];
      }
      return next;
    });
  }, [w.attachments]);

  const handleAnnotateAttach = async ({ file, label, description }: AnnotateResult) => {
    const [stored] = await w.attach([file]);
    if (stored !== undefined) {
      const url = URL.createObjectURL(file);
      setAttachThumbs((prev) => ({ ...prev, [stored]: url }));
    }
    const note = description !== "" ? `[${label}] ${description}` : `[${label}]`;
    setAnnotateDraft({ nonce: Date.now(), text: note });
  };

  const canAnnotate = Boolean(activeProject && activeSession);
  useEffect(() => {
    if (!canAnnotate && annotateOpen) setAnnotateOpen(false);
  }, [canAnnotate, annotateOpen]);

  return (
    <div className="app">
      <Sidebar
        collapsed={!sidebarOpen}
        drafts={sidebarItems(workspace, "draft", workspace.active)}
        folders={sidebarItems(workspace, "folder", workspace.active)}
        rootName={ROOT_NAME}
        onOpen={w.openFile}
        onNewDraft={() => void w.createDraft()}
        onAddProject={() => setAddOpen(true)}
        onDelete={w.removeProject}
        onSettings={() => setAccountOpen((open) => !open)}
        onExpand={() => setSidebarOpen(true)}
      />
      <div className="main">
        <TabStrip
          tabs={projectTabs(workspace)}
          activeId={workspace.active}
          sidebarOpen={sidebarOpen}
          initial={(status?.email ?? "?").charAt(0).toUpperCase()}
          accountOpen={accountOpen}
          onToggleSidebar={() => setSidebarOpen((open) => !open)}
          onActivate={w.openFile}
          onClose={w.closeFile}
          onNew={() => void w.createDraft()}
          onAccount={() => setAccountOpen((open) => !open)}
        />
        {activeProject && activeSession ? (
          <div
            className={chatSide === "right" ? "workspace chat-right" : "workspace"}
            ref={workspaceRef}
            style={{ ["--chat-w" as string]: `${chatWidth}px` }}
          >
            {canvasMode === "frame" ? (
              <>
                <Canvas
                  ref={canvas}
                  leftInset={24}
                  marqueeMode={designTool === "select"}
                  spacePanning={spacePanning}
                  onFitAll={fitAll}
                  onBackgroundClick={() => {
                    setActiveKey(null);
                    setDesignSelection([]);
                  }}
                  renderBackdrop={(camera) => (
                    <DesignCanvasLayer
                      scene={designScene ?? EMPTY_SCENE}
                      tool={designTool}
                      selection={designSelection}
                      spacePanning={spacePanning}
                      cameraRef={camera.latest}
                      subscribeCamera={camera.subscribe}
                      onBeforeMutate={pushHistory}
                      onChangeScene={setDesignScene}
                      onSelect={(target) => {
                        setDesignSelection(target);
                        if (target.length > 0) setActiveKey(null);
                      }}
                      onToolChange={setDesignTool}
                    />
                  )}
                >
                  {null}
                </Canvas>
                <DesignToolbar
                  tool={designTool}
                  onToolChange={setDesignTool}
                  onQuickAddFrame={quickAddDesignFrame}
                  scene={designScene}
                  selection={designSelection}
                  canUndo={historyPast.length > 0}
                  canRedo={historyFuture.length > 0}
                  onUndo={undoDesign}
                  onRedo={redoDesign}
                  onBeforeMutate={pushHistory}
                  onChangeScene={setDesignScene}
                  onDuplicateSelection={duplicateDesignSelection}
                  onDeleteSelection={deleteDesignSelection}
                />
                <DesignDock
                  frames={designScene.frames}
                  selection={designSelection}
                  leftInset={chatSide === "left" ? chatWidth + 28 : 16}
                  onSelectFrame={(frame) => {
                    setDesignSelection([{ kind: "frame", frameId: frame.id }]);
                    setDesignTool("select");
                    canvas.current?.focus({
                      x: frame.x,
                      y: frame.y,
                      width: frame.width,
                      height: frame.height,
                    });
                  }}
                  onAddFrame={quickAddDesignFrame}
                />
              </>
            ) : (
              <WebStudio
                placed={placed}
                htmls={preview.htmls}
                projectDir={activeProject.dir}
                selectedKey={currentKey}
                annotateOpen={annotateOpen}
                onSelect={(key) => {
                  setActiveKey(key);
                  setDesignSelection([]);
                }}
                onToggleAnnotate={() => setAnnotateOpen((open) => !open)}
                onUrl={frames.setUrl}
                onAddBlank={() => void addBlank()}
                onAddUrl={addUrl}
                onReloadPreview={preview.reload}
              />
            )}
            <div className="canvas-mode-wrap" style={{ left: chatSide === "left" ? chatWidth + 28 : 16 }}>
              <div className="canvas-mode-slider" role="tablist" aria-label="Mode kanvas">
                <button
                  type="button"
                  role="tab"
                  aria-selected={canvasMode === "frame"}
                  className={canvasMode === "frame" ? "canvas-mode-tab active" : "canvas-mode-tab"}
                  onClick={() => setCanvasMode("frame")}
                >
                  Frame Desain
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={canvasMode === "live"}
                  className={canvasMode === "live" ? "canvas-mode-tab active" : "canvas-mode-tab"}
                  onClick={() => setCanvasMode("live")}
                >
                  Live Web
                </button>
              </div>
            </div>
            <ChatResizer
              width={chatWidth}
              side={chatSide}
              min={CHAT_MIN}
              limit={() => Math.min(CHAT_MAX, (workspaceRef.current?.clientWidth ?? CHAT_MAX) - CANVAS_MIN)}
              onWidth={setChatWidth}
            />
            <ChatPane
              width={chatWidth}
              side={chatSide}
              onToggleSide={() => setChatSide((prev) => (prev === "left" ? "right" : "left"))}
              projectDir={activeProject.dir}
              projectKind={activeProject.source}
              chat={activeSession.chat}
              sessions={sessionItems(workspace, activeProject.id)}
              activeSessionId={activeSession.id}
              running={w.running}
              blocked={w.blocked}
              status={status}
              selection={w.selection}
              providers={[CLAUDE_PROVIDER, ...providers]}
              effort={w.effort}
              permission={w.permission}
              usage={w.usage}
              attachments={w.attachments}
              selectedFrame={selectedFrame}
              externalThumbs={attachThumbs}
              annotateDraft={annotateDraft}
              onSelect={w.setSelection}
              onAddProvider={addProvider}
              onEffort={w.setEffort}
              onPermission={w.setPermission}
              onAttach={w.attach}
              onDetach={w.detach}
              onRefreshStatus={() => void refreshStatus()}
              onSend={(text, contextInfo) => {
                const modeNote =
                  canvasMode === "frame"
                    ? "Mode kanvas aktif: Frame Desain (untuk slide/carousel/banner/desain frame, tulis ke kanvas.design.json)."
                    : "Mode kanvas aktif: Live URL / HTML.";
                const combinedContext = contextInfo ? `${modeNote}\n${contextInfo}` : modeNote;
                if (activeProject.source === "folder" && !trustedDirs.includes(activeProject.dir)) {
                  setPendingTrustSend({
                    dir: activeProject.dir,
                    text,
                    contextInfo: combinedContext,
                  });
                  return;
                }
                w.send(text, combinedContext);
              }}
              onStop={w.stop}
              onNewSession={() => void w.newSession()}
              onSelectSession={w.selectSession}
              onAnswer={w.answer}
              onSubmitAnswers={w.submitAnswers}
              onSkip={w.skipQuestions}
            />
          </div>
        ) : (
          <div className="empty-workspace">
            <h2>Tidak ada proyek terbuka</h2>
            <p>Pilih proyek di sidebar, atau buat draft baru.</p>
            <button type="button" className="btn primary" onClick={() => void w.createDraft()}>
              Draft baru
            </button>
          </div>
        )}
      </div>
      {addOpen && (
        <AddProjectDialog
          onClose={() => setAddOpen(false)}
          onExisting={w.addFolder}
          onClone={w.cloneFolder}
          onNew={w.createFolder}
        />
      )}
      {pendingTrustSend && (
        <TrustWorkspaceDialog
          dir={pendingTrustSend.dir}
          onCancel={() => setPendingTrustSend(null)}
          onTrust={() => {
            const next = [...new Set([...trustedDirs, pendingTrustSend.dir])];
            setTrustedDirs(next);
            try {
              localStorage.setItem(TRUSTED_KEY, JSON.stringify(next));
            } catch {
              // Ignore storage quota errors.
            }
            const { text, contextInfo } = pendingTrustSend;
            setPendingTrustSend(null);
            w.send(text, contextInfo);
          }}
        />
      )}
      {accountOpen && (
        <AccountMenu
          status={status}
          theme={theme}
          onTheme={setTheme}
          onSetPath={setPath}
          onInstall={install}
          onClose={() => setAccountOpen(false)}
        />
      )}
      {annotateOpen && canAnnotate && (
        <AnnotateOverlay
          onClose={() => setAnnotateOpen(false)}
          onAttach={handleAnnotateAttach}
        />
      )}
    </div>
  );
}
