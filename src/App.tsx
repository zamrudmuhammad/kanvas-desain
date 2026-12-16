import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { claudeStatus, gitWorktreeAdd, gitWorktreeRemove, installClaude, isTauri, listenAgent, listenProjectChanged, pageCreate, pagesDelete, projectNotesRead, projectNotesWrite, projectReveal, readDesignSceneFile, setClaudePath, writeDesignSceneFile, writeProjectHtml, type ClaudeStatus, type PageNoteEntry } from "./agent";
import { SettingsDialog, type ThemeChoice } from "./settings/SettingsDialog";
import { AnnotateOverlay, type AnnotateResult, type AnnotateTarget } from "./annotate/AnnotateOverlay";
import { ChatPane, type SessionItem } from "./chat/ChatPane";
import { type AnnotateTag, type SelectedFrameInfo } from "./chat/Composer";
import { Icon } from "./icons";
import { ErrorToastHost, notifyError } from "./components/ErrorToast";
import { Canvas, type CanvasHandle } from "./preview/Canvas";
import { DesignPageChrome, DesignPages, FRAME_BAR, FRAME_PAD, PageLayer } from "./preview/DesignPages";
import { usePreview } from "./preview/usePreview";
import { AddProjectDialog } from "./shell/AddProjectDialog";
import { PromoteConceptDialog } from "./shell/PromoteConceptDialog";
import { RepoWorkspacePane } from "./repo/RepoWorkspacePane";
import { TrustWorkspaceDialog } from "./shell/TrustWorkspaceDialog";
import { Sidebar, type SidebarItem } from "./shell/Sidebar";
import { TabStrip } from "./shell/TabStrip";
import { Button, IconButton } from "./ui/Button";
import { type CanvasMode } from "./shell/CanvasModeSwitch";
import { projectIsRunning, sessionsOf, migrateConceptPath, type Workspace } from "./workspace/store";
import { useWorkspace } from "./workspace/useWorkspace";
import { ChatResizer } from "./chat/ChatResizer";
import { type FrameStore } from "./preview/frames";
import { useFrames } from "./preview/useFrames";
import { CLAUDE_PROVIDER, loadProviders, saveProviders, type Provider } from "./providers";
import { applyDesignBoxes, deviceFromHtml, deviceWidthFromHtml, layoutFrames } from "./preview/frames";
import { buildEdges, checkFlow, describeProject, spotResolver } from "./flow/graph";
import { BRIEFING_RULES } from "./flow/briefing";
import { DESIGN_RULES, QUICK_ACTIONS, rebuildPrompt } from "./flow/instructions";
import { FIT_RULES } from "./flow/layoutCheck";
import { usePageCheck } from "./flow/usePageCheck";
import { FlowLayer } from "./flow/FlowLayer";
import { SectionLayer } from "./flow/SectionLayer";
import { Presentation } from "./flow/Presentation";
import { parsePageMeta, PRESENTABLE } from "./flow/meta";
import { isVariant, parentFile, stateOfFile, variantFrames, withVariantHtml } from "./flow/variants";
import { buildNewPage, isBlankPage } from "./flow/newPage";
import { buildSections, exactSizes, layoutSections, pointBeforeGap, type Links } from "./flow/sections";
import { PageRail } from "./preview/PageRail";
import { usePageThumbs } from "./preview/pageThumbs";
import { knownMeasure, usePageHeights } from "./preview/pageHeights";
import { setAssetRoot } from "./preview/assetInline";
import { useAssetStamps } from "./preview/assetStamps";
import { WebStudio, type StudioView } from "./preview/WebStudio";
import { AllCanvasesView } from "./preview/AllCanvasesView";
import { DraftsHub } from "./preview/DraftsHub";
import { NewCanvasView } from "./preview/NewCanvasView";
import { DesignCanvasLayer } from "./design/DesignCanvasLayer";
import { DesignToolbar } from "./design/DesignToolbar";
import { extractStreamingDesignEdit, extractStreamingDesignScene } from "./design/streamParser";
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

const THEME_KEY = "kanvas.theme";
const CANVAS_MODE_KEY = "kanvas.mode";
const CHAT_SIDE_KEY = "kanvas.chatSide";
const TRUSTED_KEY = "kanvas.trustedWorkspaces.v1";

function loadTrustedDirs(): string[] {
  try {
    const raw = localStorage.getItem(TRUSTED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((v): v is string => typeof v === "string").map(migrateConceptPath))]
      : [];
  } catch {
    return [];
  }
}
const SIDEBAR_KEY = "kanvas.sidebar";
const CHAT_WIDTH_KEY = "kanvas.chatWidth";
const SIDEBAR_WIDTH_KEY = "kanvas.sidebarWidth";
const SIDEBAR_DEFAULT = 210;
const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 380;
const CHAT_DEFAULT = 380;
const CHAT_MIN = 320;
const CHAT_MAX = 640;
const CANVAS_MIN = 320;

function storedSidebarWidth(): number {
  const value = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
  return value >= SIDEBAR_MIN && value <= SIDEBAR_MAX ? value : SIDEBAR_DEFAULT;
}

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
        folderId: project.folderId ?? null,
      },
    ];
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
  /** An element picked by the star on a prototype element; the annotation opens on it. */
  const [annotateTarget, setAnnotateTarget] = useState<AnnotateTarget | null>(null);
  useEffect(() => {
    if (!annotateOpen) setAnnotateTarget(null);
  }, [annotateOpen]);
  const [annotateDraft, setAnnotateDraft] = useState<{
    nonce: number;
    label: string;
    description: string;
    attachment?: string;
    photo?: string;
  } | null>(null);
  const [attachThumbs, setAttachThumbs] = useState<Record<string, string>>({});
  const [addOpen, setAddOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const switchTimer = useRef<number | null>(null);
  const [theme, setTheme] = useState<ThemeChoice>(storedTheme);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(
    () => localStorage.getItem(SIDEBAR_KEY) !== "0",
  );
  const [chatWidth, setChatWidth] = useState<number>(storedChatWidth);
  const [sidebarWidth, setSidebarWidth] = useState<number>(storedSidebarWidth);
  const [providers, setProviders] = useState<Provider[]>(loadProviders);
  const { workspace, activeProject, activeSession } = w;
  const [canvasScopeDirs, setCanvasScopeDirs] = useState<Record<string, string>>({});
  const effectiveCanvasDir = activeProject ? (canvasScopeDirs[activeProject.id] ?? activeProject.dir) : null;
  const preview = usePreview(effectiveCanvasDir);
  const frames = useFrames(effectiveCanvasDir);
  const [designScene, setDesignScene] = useState<DesignScene>(() =>
    loadDesignScene(effectiveCanvasDir),
  );
  const [pageNotes, setPageNotes] = useState<Record<string, PageNoteEntry>>({});
  const [designTool, setDesignTool] = useState<DesignTool>("select");
  const [designSelection, setDesignSelection] = useState<DesignSelection>([]);
  const [selectedPageKeys, setSelectedPageKeys] = useState<string[]>([]);
  const [pendingTrash, setPendingTrash] = useState<{
    dir: string;
    files: string[];
    sectionId?: string;
    label?: string;
  } | null>(null);
  const [allCanvasesOpen, setAllCanvasesOpen] = useState(false);
  /** Drafts home (folder browser for drafts); null when closed. */
  const [draftsHub, setDraftsHub] = useState<{ folderId: string | null } | null>(null);
  const [allCanvasesFilter, setAllCanvasesFilter] = useState<"all" | "drafts" | "projects">("all");
  const [newCanvasOpen, setNewCanvasOpen] = useState(false);
  const [openPagesNonce, setOpenPagesNonce] = useState(0);
  const [openHub, setOpenHub] = useState<{ nonce: number; dir?: string }>({ nonce: 0 });
  const pendingNewCanvasPromptRef = useRef<string | null>(null);
  const [historyPast, setHistoryPast] = useState<{ scene: DesignScene; frames: FrameStore }[]>([]);
  const [historyFuture, setHistoryFuture] = useState<{ scene: DesignScene; frames: FrameStore }[]>([]);
  const [spacePanning, setSpacePanning] = useState(false);
  const clipboardRef = useRef<ReturnType<typeof cloneSelectedPayload> | null>(null);
  const [canvasMode, setCanvasMode] = useState<CanvasMode>("live");
  const [studioView, setStudioView] = useState<StudioView>("hub");
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const [chatSide, setChatSide] = useState<"left" | "right">(() =>
    localStorage.getItem(CHAT_SIDE_KEY) === "right" ? "right" : "left",
  );
  const [trustedDirs, setTrustedDirs] = useState<string[]>(loadTrustedDirs);
  const [projectViews, setProjectViews] = useState<Record<string, "concepts" | "repo">>(() => {
    try {
      const raw = localStorage.getItem("kanvas.projectViews.v1");
      return raw ? (JSON.parse(raw) as Record<string, "concepts" | "repo">) : {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("kanvas.projectViews.v1", JSON.stringify(projectViews));
    } catch {
      // Ignore storage quota errors.
    }
  }, [projectViews]);
  const [repoPaneOpen, setRepoPaneOpen] = useState(true);
  const [promoteOpen, setPromoteOpen] = useState(false);
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (event.message?.includes("ResizeObserver")) return;
      notifyError("Terjadi error pada aplikasi", event.message || "Error tidak diketahui");
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason instanceof Error ? event.reason.message : String(event.reason ?? "Promise rejected");
      notifyError("Proses terhenti karena error", reason);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  const [composerDraft, setComposerDraft] = useState("");
  const [annotateTags, setAnnotateTags] = useState<AnnotateTag[]>([]);
  const [pendingTrustSend, setPendingTrustSend] = useState<{
    dir: string;
    text: string;
    contextInfo?: string;
  } | null>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const lastDiskJsonRef = useRef<string>("");
  const designSceneRef = useRef<DesignScene>(designScene);
  designSceneRef.current = designScene;
  const streamBufRef = useRef<Map<string, { tool: "Write" | "Edit"; raw: string; base: DesignScene }>>(
    new Map(),
  );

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
        if (
          inner.type === "content_block_start" &&
          inner.content_block?.type === "tool_use" &&
          (inner.content_block.name === "Write" || inner.content_block.name === "Edit")
        ) {
          streamBufRef.current.set(key, {
            tool: inner.content_block.name,
            raw: "",
            base: designSceneRef.current,
          });
        } else if (
          inner.type === "content_block_delta" &&
          inner.delta?.type === "input_json_delta" &&
          typeof inner.delta.partial_json === "string"
        ) {
          const prev = streamBufRef.current.get(key);
          if (!prev) return;
          const nextRaw = prev.raw + inner.delta.partial_json;
          streamBufRef.current.set(key, { ...prev, raw: nextRaw });
          const parsed =
            prev.tool === "Write"
              ? extractStreamingDesignScene(nextRaw, prev.base)
              : extractStreamingDesignEdit(nextRaw, prev.base);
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
    if (!isTauri()) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    void listen<{ dir: string; scene: DesignScene }>("design-scene-updated", (event) => {
      if (!alive) return;
      const { dir, scene } = event.payload;
      if (!dir || dir !== activeProject?.dir || !Array.isArray(scene?.frames)) return;
      lastDiskJsonRef.current = JSON.stringify(scene, null, 2);
      setDesignScene(scene);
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
    localStorage.setItem(CANVAS_MODE_KEY, canvasMode);
  }, [canvasMode]);

  useEffect(() => {
    localStorage.setItem(CHAT_SIDE_KEY, chatSide);
  }, [chatSide]);

  useEffect(() => {
    const dir = effectiveCanvasDir;
    const local = loadDesignScene(dir);
    lastDiskJsonRef.current = JSON.stringify(local, null, 2);
    setDesignScene(local);
    setPageNotes({});
    setDesignSelection([]);
    setHistoryPast([]);
    setHistoryFuture([]);
    if (!dir) return;

    let alive = true;
    const syncFromDisk = async () => {
      try {
        const notes = await projectNotesRead(dir);
        if (alive) setPageNotes(notes);
      } catch {
        // Ignore missing notes.
      }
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
  }, [effectiveCanvasDir]);

  useEffect(() => {
    const dir = effectiveCanvasDir;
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
    setHistoryPast((prev) => [
      ...prev.slice(-49),
      { scene: structuredClone(designScene), frames: structuredClone(frames.store) },
    ]);
    setHistoryFuture([]);
  };

  const undoDesign = () => {
    if (historyPast.length === 0) return;
    const prev = historyPast[historyPast.length - 1];
    setHistoryPast((p) => p.slice(0, -1));
    setHistoryFuture((f) => [
      ...f,
      { scene: structuredClone(designScene), frames: structuredClone(frames.store) },
    ]);
    setDesignScene(prev.scene);
    frames.restoreStore(prev.frames);
    setDesignSelection([]);
  };

  const redoDesign = () => {
    if (historyFuture.length === 0) return;
    const next = historyFuture[historyFuture.length - 1];
    setHistoryFuture((f) => f.slice(0, -1));
    setHistoryPast((p) => [
      ...p,
      { scene: structuredClone(designScene), frames: structuredClone(frames.store) },
    ]);
    setDesignScene(next.scene);
    frames.restoreStore(next.frames);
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
        if (canvasMode === "frame") {
          setDesignTool("select");
          setDesignSelection([]);
          setActiveKey(null);
        }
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

      if (k === "v") {
        setDesignTool("select");
        setAnnotateOpen(false);
      } else if (k === "f") {
        setDesignTool("frame");
        setAnnotateOpen(false);
      } else if ((e.key === "Backspace" || e.key === "Delete") && designSelection.length > 0) {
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
    const onWindowBlur = () => setSpacePanning(false);

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [designSelection, designScene, historyPast, historyFuture, canvasMode]);

  /** Creates a blank HTML page from a picked size preset, grouped into the active section if one is selected. */
  const createBlankHtmlPage = (
    preset: { name: string; width: number; height: number },
    mode: "frame" | "live",
    options?: { targetSectionId?: string | null; forceNewSection?: boolean; forceJoin?: boolean },
  ) => {
    const dir = effectiveCanvasDir;
    if (!dir) return false;
    const referenceKey = mode === "frame" ? designPageKey : currentKey;
    const selectedSection = options?.forceNewSection
      ? undefined
      : (options?.targetSectionId
          ? sections.find((section) => section.id === options.targetSectionId)
          : undefined) ??
        (mode === "frame" ? sectionLayout.laid.find((item) => item.section.id === designSectionId)?.section : undefined) ??
        sections.find((section) => referenceKey !== null && section.pages.includes(referenceKey));
    const target = selectedSection
      ? {
          section: selectedSection,
          files: selectedSection.pages.flatMap((key) => {
            const item = designItems.find((entry) => entry.key === key);
            return item?.page && !isVariant(item.page) ? [{ file: item.page, html: preview.htmls[item.page] }] : [];
          }),
        }
      : undefined;
    const made = buildNewPage(preset, target, sections, preview.pages, Boolean(options?.forceJoin));
    void writeProjectHtml(dir, made.file, made.html)
      .then(() => {
        const key = `page:${made.file}`;
        setDesignSectionId(null);
        setDesignSelection([]);
        if (mode === "frame") {
          setDesignPageKey(key);
          setPendingDesignKey(key);
        } else {
          setActiveKey(key);
          setPendingKey(key);
        }
        preview.reload();
      })
      .catch((error) => window.alert(String(error)));
    return true;
  };

  /** A size picked in a "+" menu makes a blank page with its tags (section, kind, order, size), in the selected design when it is the same kind. */
  const quickAddDesignFrame = (preset?: { name: string; width: number; height: number }) => {
    if (preset && createBlankHtmlPage(preset, "frame")) return;
    pushHistory();
    const rightEdge = designScene.frames.reduce(
      (max, f) => Math.max(max, f.x + f.width + 64),
      0,
    );
    const baseY = designScene.frames[0]?.y ?? 1060;
    const nextIndex = designScene.frames.length + 1;
    const base = createSampleDesignFrame(nextIndex, rightEdge, baseY);
    const frame = preset
      ? {
          ...base,
          name: `${preset.name} ${nextIndex}`,
          width: preset.width,
          height: preset.height,
        }
      : base;
    setDesignScene((prev) => ({ frames: [...prev.frames, frame] }));
    setDesignSelection([{ kind: "frame", frameId: frame.id }]);
    setDesignTool("select");
    canvas.current?.focus({ x: frame.x, y: frame.y, width: frame.width, height: frame.height });
  };
  const addProvider = (provider: Provider) => setProviders((prev) => [...prev, provider]);
  const canvas = useRef<CanvasHandle>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [contextDismissed, setContextDismissed] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const placed = useMemo(() => layoutFrames(preview.pages, frames.store), [preview.pages, frames.store]);
  /** Whether the states a page lists are drawn as pictures next to it (they are always there in Live Web). */
  const [showStates, setShowStates] = useState(() => {
    try {
      return localStorage.getItem("kanvas.states.hidden") !== "1";
    } catch {
      return true;
    }
  });
  const toggleStates = () =>
    setShowStates((on) => {
      try {
        localStorage.setItem("kanvas.states.hidden", on ? "1" : "0");
      } catch {
        /* it just will not be remembered */
      }
      return !on;
    });
  const stateFrames = useMemo(() => (showStates ? variantFrames(placed, preview.htmls) : []), [showStates, placed, preview.htmls]);
  /** The html of every page, and of every state of a page under its virtual name (`orders.html#empty`). */
  const pageHtmls = useMemo(() => withVariantHtml(preview.htmls, stateFrames), [preview.htmls, stateFrames]);
  /** The HTML pages: what the Design canvas shows (Live URLs stay in Live Web), each followed by its states. */
  const designItems = useMemo(() => {
    const pages = placed.filter((item) => item.kind === "design");
    if (stateFrames.length === 0) return pages;
    const out: typeof pages = [];
    for (const page of pages) {
      out.push(page);
      out.push(...stateFrames.filter((frame) => parentFile(frame.page as string) === page.page));
    }
    return out;
  }, [placed, stateFrames]);
  const pageFiles = useMemo(
    () => designItems.map((item) => ({ key: item.key, file: item.page as string, html: pageHtmls[item.page as string], width: frames.store.design?.[item.key]?.width })),
    [designItems, pageHtmls, frames.store.design],
  );
  /** The designs in this project: pages grouped by what they say about themselves (kanvas:section, kind, order). */
  const sections = useMemo(() => buildSections(pageFiles), [pageFiles]);
  /** The section each page belongs to, for the agent's context. */
  const sectionNameOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const section of sections) for (const key of section.pages) map.set(key, section.name);
    return map;
  }, [sections]);
  const exact = useMemo(() => {
    const sizes = exactSizes(pageFiles);
    // A size the user picked in the frame's menu wins over the one the page says.
    for (const key of Object.keys(sizes)) {
      const picked = frames.store.design?.[key]?.size;
      if (picked) sizes[key] = picked;
    }
    return sizes;
  }, [pageFiles, frames.store.design]);
  /** Pages with their size: a device width (the one they ask for, or the one the user picked), or the exact size of a slide or an ad. */
  const designWidths = useMemo(() => {
    const kindOf = new Map<string, string>();
    for (const section of sections) for (const key of section.pages) kindOf.set(key, section.kind);
    return applyDesignBoxes(
      designItems.map((item) => {
        // The page may ask for its device (an app with none means a phone); a size the user chose in the frame wins over it.
        if (frames.store.design?.[item.key]?.width !== undefined) return item;
        const asked = deviceWidthFromHtml(item.page ? pageHtmls[item.page] : undefined) ?? (kindOf.get(item.key) === "app" ? 440 : undefined);
        return asked === undefined ? item : { ...item, width: asked };
      }),
      frames.store.design,
      undefined,
      exact,
    );
  }, [designItems, sections, exact, frames.store.design, pageHtmls]);
  /** What each page's local files look like, so a changed image or stylesheet re-photographs the page and an unchanged one never does. */
  setAssetRoot(activeProject?.dir);
  const assets = useAssetStamps(activeProject?.dir, designItems, pageHtmls);
  const pageStamps = assets.stamps;
  const refreshPictures = assets.refresh;
  const recheckAssets = assets.recheck;
  /** The height of each page is its own: its content at the width of its device, measured once (a slide or an ad has its own). */
  usePageCheck();
  const pageHeights = usePageHeights(
    designWidths.map((item) => ({ ...item, fixedHeight: exact[item.key]?.height, stamp: pageStamps[item.key] })),
    pageHtmls,
  );
  /** Where each page leads (what its links open), read from the pages: the flow of an app or a site is laid out along it. */
  const pageLinks = useMemo(() => {
    const find = spotResolver(designItems.map((item) => ({ key: item.key, file: item.page as string })));
    const links: Links = new Map();
    for (const item of designWidths) {
      const html = item.page ? pageHtmls[item.page] : undefined;
      const spots = html === undefined ? undefined : knownMeasure(html, item.width, exact[item.key]?.height, pageStamps[item.key])?.spots;
      if (!spots) continue;
      const seen = new Set<string>();
      const out: { to: string; nav: boolean }[] = [];
      // In reading order: top to bottom, then left to right. A state's picture only keeps the links that change the state.
      const own = isVariant(item.page);
      for (const spot of [...spots].sort((a, b) => a.y - b.y || a.x - b.x)) {
        if (own && spot.file !== "" && spot.state === undefined) continue;
        const to = find(spot, item.page as string).target?.key;
        if (!to || to === item.key || seen.has(`${to}|${spot.nav}`)) continue;
        seen.add(`${to}|${spot.nav}`);
        out.push({ to, nav: spot.nav });
      }
      links.set(item.key, out);
    }
    return links;
    // The measurements arrive with `pageHeights`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [designItems, designWidths, pageHeights, pageHtmls, exact]);
  /** The gap adjuster of each design: how far apart its pages are across and down, as shares of the usual gap (an earlier version kept one number). */
  const gapShares = useMemo(() => {
    const out: Record<string, { x: number; y: number }> = {};
    const clean = (value: number | undefined) => (value !== undefined && Number.isFinite(value) && value > 0 ? Math.min(3, Math.max(0.4, value)) : 1);
    for (const [id, value] of Object.entries(frames.store.gaps ?? {})) {
      out[id] = typeof value === "number" ? { x: clean(value), y: clean(value) } : { x: clean(value?.x), y: clean(value?.y) };
    }
    return out;
  }, [frames.store.gaps]);
  /** Where everything goes: each section from its own start, its pages in order along rows that wrap, never on top of another. */
  const sectionLayout = useMemo(
    () =>
      layoutSections(
        sections,
        designWidths.map((item) => {
          const box = frames.store.design?.[item.key];
          return {
            key: item.key,
            width: item.width,
            height: pageHeights[item.key] ?? item.height,
            pinned: box?.x !== undefined && box?.y !== undefined ? { x: box.x, y: box.y } : undefined,
          };
        }),
        frames.store.sections,
        designScene.frames,
        pageLinks,
        gapShares,
      ),
    [sections, designWidths, pageHeights, frames.store.design, frames.store.sections, gapShares, designScene.frames, pageLinks],
  );
  const designPlaced = useMemo(() => {
    const at = new Map<string, { x: number; y: number }>();
    for (const laid of sectionLayout.laid) for (const [key, position] of Object.entries(laid.positions)) at.set(key, position);
    // The height is the page's own, once measured (a slide or an ad has its own already).
    return designWidths.map((item) => ({ ...item, ...(at.get(item.key) ?? {}), height: item.fixed ? item.height : (pageHeights[item.key] ?? item.height) }));
  }, [designWidths, sectionLayout, pageHeights]);
  // A section starts where it was first put and stays there, once every page is measured (the first guess would be off).
  const everyPageMeasured = designWidths.every((item) => pageHeights[item.key] !== undefined);
  const originsKey = Object.entries(sectionLayout.origins)
    .filter(([id, origin]) => frames.store.sections?.[id]?.x !== origin.x || frames.store.sections?.[id]?.y !== origin.y)
    .map(([id, origin]) => `${id}@${origin.x},${origin.y}`)
    .join("|");
  useEffect(() => {
    if (!everyPageMeasured || originsKey === "") return;
    const changed: Record<string, { x: number; y: number }> = {};
    for (const [id, origin] of Object.entries(sectionLayout.origins)) {
      const saved = frames.store.sections?.[id];
      if (!saved || saved.x !== origin.x || saved.y !== origin.y) changed[id] = origin;
    }
    frames.setSectionOrigins(changed);
    // `originsKey` says what was decided.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originsKey, everyPageMeasured]);
  /** A small picture of each page for the rail, made once its height is known. */
  const thumbPages = useMemo(
    () =>
      designPlaced
        .filter((item) => item.page !== undefined && !isVariant(item.page) && pageHeights[item.key] !== undefined && pageStamps[item.key] !== undefined)
        .map((item) => ({ key: item.key, html: pageHtmls[item.page as string], width: item.width, height: item.height, stamp: pageStamps[item.key] })),
    [designPlaced, pageHeights, pageHtmls, pageStamps],
  );
  const pageThumbs = usePageThumbs(thumbPages);
  /** The prototype, read from the pages: which link or button leads where; and what is wrong with it. */
  const flowPages = useMemo(
    () =>
      designPlaced.map((item) => ({
        key: item.key,
        file: item.page as string,
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        states: item.page ? parsePageMeta(pageHtmls[item.page]).states : undefined,
        ...(() => {
          const known = item.page && pageHtmls[item.page] !== undefined ? knownMeasure(pageHtmls[item.page], item.width, exact[item.key]?.height, pageStamps[item.key]) : undefined;
          return { spots: known?.spots ?? [], layout: known?.issues };
        })(),
      })),
    // The measurements arrive with `pageHeights`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [designPlaced, pageHeights, pageHtmls, exact],
  );
  const flowEdges = useMemo(() => buildEdges(flowPages, sections), [flowPages, sections]);
  const [hiddenFlows, setHiddenFlows] = useState<Record<string, boolean>>({});
  const visibleFlowEdges = useMemo(() => flowEdges.filter((edge) => !hiddenFlows[edge.sectionId]), [flowEdges, hiddenFlows]);
  const flowIssues = useMemo(() => (everyPageMeasured ? checkFlow(flowPages, sections) : []), [flowPages, sections, everyPageMeasured]);
  const projectMap = useMemo(() => describeProject(flowPages, sections, flowIssues), [flowPages, sections, flowIssues]);
  const [designPageKey, setDesignPageKey] = useState<string | null>(null);
  /** The design (section) the user has selected by its label on the canvas. */
  const [designSectionId, setDesignSectionId] = useState<string | null>(null);
  /** Set once the Design canvas has been opened: from then on it stays mounted (hidden) while Live Web is shown. */
  const [designKept, setDesignKept] = useState(false);
  const [liveKept, setLiveKept] = useState(false);
  const [repoKept, setRepoKept] = useState(false);
  useEffect(() => {
    if (canvasMode === "frame") setDesignKept(true);
  }, [canvasMode]);
  /** A page just made from a "+" menu: the canvas moves to it once it has been laid out. */
  const [pendingDesignKey, setPendingDesignKey] = useState<string | null>(null);
  useEffect(() => {
    if (pendingDesignKey === null) return;
    const page = designPlaced.find((item) => item.key === pendingDesignKey);
    if (!page) return;
    canvas.current?.focus({ x: page.x, y: page.y, width: page.width, height: page.height });
    setPendingDesignKey(null);
  }, [pendingDesignKey, designPlaced]);
  /** The deck being presented full screen, by section id. */
  const [presenting, setPresenting] = useState<string | null>(null);
  useEffect(() => {
    if (designPageKey !== null) setDesignSectionId(null);
  }, [designPageKey]);
  /** What does not fit its frame, per page and as a count per section (the card and the section label show it). */
  const layoutByPage = useMemo(() => {
    const byPage: Record<string, string[]> = {};
    for (const page of flowPages) if (page.layout?.length && !isVariant(page.file)) byPage[page.key] = page.layout.map((issue) => issue.detail);
    return byPage;
  }, [flowPages]);
  const layoutBySection = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const section of sections) {
      const count = section.pages.filter((key) => layoutByPage[key]).length;
      if (count) counts[section.id] = count;
    }
    return counts;
  }, [sections, layoutByPage]);
  const issuesBySection = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const issue of flowIssues) counts[issue.sectionId] = (counts[issue.sectionId] ?? 0) + 1;
    return counts;
  }, [flowIssues]);
  /** The page the pointer is over. Leaving is delayed a moment, so the pointer can go from the page to its move handle. */
  const [designHoverKey, setDesignHoverKey] = useState<string | null>(null);
  const hoverTimer = useRef(0);
  const hoverDesignPage = (key: string | null) => {
    window.clearTimeout(hoverTimer.current);
    if (key !== null) setDesignHoverKey(key);
    else hoverTimer.current = window.setTimeout(() => setDesignHoverKey(null), 160);
  };

  useEffect(() => {
    // Only pages still at their default spot push design frames away; a page the user placed stays where it is.
    const untouched = placed.filter((item) => item.kind === "design" && !frames.store.design?.[item.key]);
    if (untouched.length === 0 || designScene.frames.length === 0) return;
    const htmlBottom = untouched.reduce((max, item) => Math.max(max, item.height), 900);
    const overlapsHtml = (f: { x: number; y: number; width: number; height: number }) =>
      untouched.some(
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
  }, [placed, designScene.frames, frames.store.design]);
  const { flowByPage, sectionByPage, firstFlowStartKey } = useMemo(() => {
    const flowMap: Record<string, { sectionId: string; label: string }> = {};
    const secMap: Record<string, string> = {};
    let flowIndex = 1;
    let firstKey: string | null = null;
    for (const entry of sectionLayout.laid) {
      for (const pageKey of entry.section.pages) {
        secMap[pageKey] = entry.section.id;
      }
      if (PRESENTABLE.includes(entry.section.kind) || entry.section.pages.length === 0) continue;
      const saved = frames.store.flowStarts?.[entry.section.id];
      const startKey = saved && entry.section.pages.includes(saved) ? saved : entry.section.pages[0];
      if (startKey) {
        if (!firstKey) firstKey = startKey;
        flowMap[startKey] = { sectionId: entry.section.id, label: `Flow ${flowIndex}` };
        flowIndex += 1;
      }
    }
    return { flowByPage: flowMap, sectionByPage: secMap, firstFlowStartKey: firstKey };
  }, [sectionLayout.laid, frames.store.flowStarts]);

  const currentKey = placed.some((item) => item.key === activeKey)
    ? activeKey
    : !contextDismissed && !designSectionId && firstFlowStartKey && placed.some((item) => item.key === firstFlowStartKey)
      ? firstFlowStartKey
      : null;
  const selectedItem = placed.find((item) => item.key === currentKey) ?? null;
  const firstDesignSel = designSelection[0] ?? null;
  const selectedDesignFrame = firstDesignSel
    ? designScene.frames.find((f) => f.id === firstDesignSel.frameId) ?? null
    : null;
  const selectedDesignChild =
    firstDesignSel?.kind === "child" && selectedDesignFrame
      ? selectedDesignFrame.children.find((c) => c.id === firstDesignSel.childId) ?? null
      : null;

  useEffect(() => {
    if (activeKey !== null || firstDesignSel !== null) setContextDismissed(false);
  }, [activeKey, firstDesignSel?.frameId, firstDesignSel?.kind]);

  // Pilihan halaman Prototype di-reset saat masuk Design agar kembali ke Flow Start saat kembali ke Prototype (kecuali jika dibuka langsung lewat Play Flow).
  useEffect(() => {
    if (canvasMode === "frame") setActiveKey(null);
  }, [canvasMode]);

  const effectiveLiveItem =
    canvasMode === "live"
      ? (selectedItem ?? (!contextDismissed && !selectedDesignFrame && !designSectionId ? (placed[0] ?? null) : null))
      : null;

  // An HTML page or section picked on the canvas / Pages view: it is the agent's context.
  const selectedDesignSection = designSectionId ? sectionLayout.laid.find((item) => item.section.id === designSectionId) : undefined;
  const selectedDesignPage =
    canvasMode === "frame" && designPageKey ? designPlaced.find((item) => item.key === designPageKey && item.page !== undefined) : undefined;

  /** A selected page as the agent sees it: real size, its section, and whether it is still an empty placeholder. */
  const pageTarget = (item: { key: string; page?: string; width: number; height: number }) => {
    const real = exact[item.key] ?? { width: item.width, height: item.height };
    const size = `${Math.round(real.width)}×${Math.round(real.height)}`;
    const section = sectionNameOf.get(item.key);
    const blank = isBlankPage(item.page ? pageHtmls[item.page] : undefined);
    return {
      size,
      info: `Selected page (target): ${item.page} — ${size}${section ? `, section "${section}"` : ""}, ${blank ? "EMPTY placeholder (fill this page)" : "has content"}.`,
    };
  };

  const selectedFrame: SelectedFrameInfo | null = effectiveLiveItem
    ? effectiveLiveItem.kind === "design" && effectiveLiveItem.page !== undefined
      ? {
          key: effectiveLiveItem.key,
          kind: "design",
          label: effectiveLiveItem.page,
          meta: pageTarget(effectiveLiveItem).size,
          promptInfo: selectedItem
            ? pageTarget(effectiveLiveItem).info
            : `The page the user is looking at in Live Web: ${effectiveLiveItem.page} (${pageTarget(effectiveLiveItem).size}).`,
        }
      : {
          key: effectiveLiveItem.key,
          kind: "url",
          label: effectiveLiveItem.url?.url || "URL frame",
          meta: `${effectiveLiveItem.width}×${effectiveLiveItem.height}`,
          promptInfo: `The live URL frame the user has selected: ${effectiveLiveItem.url?.url || "(empty)"} (${effectiveLiveItem.width}×${effectiveLiveItem.height}).`,
        }
      : selectedDesignChild && selectedDesignFrame
        ? {
            key: `design-node:${selectedDesignFrame.id}:${selectedDesignChild.id}`,
            kind: "design",
            label: `${selectedDesignFrame.name} › ${selectedDesignChild.name}`,
            meta:
              canvasMode === "live"
                ? `Design Frame · ${Math.round(selectedDesignChild.width)}×${Math.round(selectedDesignChild.height)}`
                : `${Math.round(selectedDesignChild.width)}×${Math.round(selectedDesignChild.height)}`,
            promptInfo: `An element inside the vector Design Frame "${selectedDesignFrame.name}" (id="${selectedDesignFrame.id}") that the user has selected: ${selectedDesignChild.type} "${selectedDesignChild.name}" (${Math.round(selectedDesignChild.width)}×${Math.round(selectedDesignChild.height)}, x=${Math.round(selectedDesignChild.x)}, y=${Math.round(selectedDesignChild.y)}, fill ${selectedDesignChild.fill}${selectedDesignChild.type === "text" ? `, text: "${selectedDesignChild.text}"` : ""})`,
          }
        : selectedDesignFrame
          ? {
              key: `design-frame:${selectedDesignFrame.id}`,
              kind: "design",
              label: selectedDesignFrame.name,
              meta:
                canvasMode === "live"
                  ? `Design Frame · ${Math.round(selectedDesignFrame.width)}×${Math.round(selectedDesignFrame.height)}`
                  : `${Math.round(selectedDesignFrame.width)}×${Math.round(selectedDesignFrame.height)}`,
              promptInfo: `The vector Design Frame the user has selected: "${selectedDesignFrame.name}" (id="${selectedDesignFrame.id}", ${Math.round(selectedDesignFrame.width)}×${Math.round(selectedDesignFrame.height)}, fill ${selectedDesignFrame.fill}, ${selectedDesignFrame.children.length} elements).`,
            }
        : selectedDesignSection
          ? {
              key: `design-section:${selectedDesignSection.section.id}`,
              kind: "design",
              label: selectedDesignSection.section.name,
              meta: `${selectedDesignSection.section.kind} · ${selectedDesignSection.section.pages.length} pages`,
              promptInfo: `The user has selected the design "${selectedDesignSection.section.name}" [${selectedDesignSection.section.kind}] on the Design canvas. Its pages, in flow order: ${selectedDesignSection.section.pages
                .map((key) => {
                  const page = designPlaced.find((item) => item.key === key)?.page;
                  return page && isBlankPage(pageHtmls[page]) ? `${page} (EMPTY placeholder, fill it)` : page;
                })
                .filter(Boolean)
                .join(", ")}. This design is where the result goes. When the user says "this app", "this design" or "this flow" they mean it: edit those files, and any new screen for it joins the same section with the next kanvas:order.`,
            }
        : selectedDesignPage
          ? {
              key: `design-page:${selectedDesignPage.key}`,
              kind: "design",
              label: isVariant(selectedDesignPage.page) ? `${parentFile(selectedDesignPage.page as string)} · ${stateOfFile(selectedDesignPage.page as string)}` : (selectedDesignPage.page ?? ""),
              meta: `${Math.round(selectedDesignPage.width)}×${Math.round(selectedDesignPage.height)}`,
              promptInfo: isVariant(selectedDesignPage.page)
                ? `The user has selected, on the Design canvas, the state "${stateOfFile(selectedDesignPage.page as string)}" of the HTML page ${parentFile(selectedDesignPage.page as string)} (a picture of the page with data-state="${stateOfFile(selectedDesignPage.page as string)}" on its <body>; it is not a file of its own). Edit ${parentFile(selectedDesignPage.page as string)}: the css for body[data-state="${stateOfFile(selectedDesignPage.page as string)}"] and the markup it shows. When the user says "this state" or "this screen" they mean it.`
                : `The HTML page the user has selected on the Design canvas: ${selectedDesignPage.page} (${Math.round(selectedDesignPage.width)}×${Math.round(selectedDesignPage.height)}). The file is in the project folder; when the user says "this page" or "this screen" they mean it.`,
            }
        : canvasMode === "frame"
          ? {
              key: "mode:design-frame",
              kind: "design",
              label: "Design Frame",
              meta: `${designScene.frames.length} frame`,
              promptInfo: `Active canvas mode: vector Design Frames (${designScene.frames.length} frames).`,
            }
          : null;

  // Beberapa frame yang dipilih sekaligus (mis. select marquee) tampil sebagai chip masing-masing.
  const selectedFrames: SelectedFrameInfo[] =
    canvasMode === "live" && !contextDismissed && selectedPageKeys.length > 1
      ? selectedPageKeys.flatMap((key) => {
          const item = placed.find((entry) => entry.key === key);
          if (!item || item.kind !== "design" || !item.page) return [];
          const target = pageTarget(item);
          return [
            {
              key: item.key,
              kind: "design" as const,
              label: item.page,
              meta: target.size,
              promptInfo: target.info,
            },
          ];
        })
      : designSelection.length > 1
      ? [...new Set(designSelection.map((sel) => sel.frameId))].flatMap((frameId) => {
          const frame = designScene.frames.find((f) => f.id === frameId);
          if (!frame) return [];
          const size = `${Math.round(frame.width)}×${Math.round(frame.height)}`;
          return [
            {
              key: `design-frame:${frame.id}`,
              kind: "design" as const,
              label: frame.name,
              meta: canvasMode === "live" ? `Design Frame · ${size}` : size,
              promptInfo: `The vector Design Frame the user has selected: "${frame.name}" (id="${frame.id}", ${size}, fill ${frame.fill}, ${frame.children.length} elements).`,
            },
          ];
        })
      : selectedFrame
        ? [selectedFrame]
        : [];

  const focusKey = (key: string) => {
    const target = placed.find((item) => item.key === key);
    if (!target) return;
    setActiveKey(key);
    canvas.current?.focus({ x: target.x, y: 0, width: target.width, height: target.height });
  };

  const presentedDeck = useMemo(() => {
    const item = presenting === null ? undefined : sectionLayout.laid.find((entry) => entry.section.id === presenting);
    if (!item) return null;
    const slides = item.section.pages.flatMap((key) => {
      const page = designPlaced.find((entry) => entry.key === key);
      const html = page?.page && !isVariant(page.page) ? preview.htmls[page.page] : undefined;
      return page && html !== undefined ? [{ key, file: page.page as string, html, width: page.width, height: page.height }] : [];
    });
    return { section: item.section, slides };
  }, [presenting, sectionLayout, designPlaced, preview.htmls]);

  /** The gap adjuster shows only under the selected design: it opens when the design's name is clicked. */
  const gapShownFor = useMemo(() => (designSectionId ? [designSectionId] : []), [designSectionId]);

  const sectionHandlers = {
    onSelect: (id: string) => {
      setDesignSectionId(id);
      setDesignPageKey(null);
      setDesignSelection([]);
    },
    onMove: (id: string, dx: number, dy: number) => {
      const item = sectionLayout.laid.find((entry) => entry.section.id === id);
      if (item) frames.moveSection(id, item.origin, dx, dy, item.section.pages);
    },
    onArrange: (id: string) => {
      const item = sectionLayout.laid.find((entry) => entry.section.id === id);
      if (item) frames.arrangeSection(item.section.pages);
    },
    onPlay: (id: string) => {
      const item = sectionLayout.laid.find((entry) => entry.section.id === id);
      if (!item) return;
      if (PRESENTABLE.includes(item.section.kind)) {
        setPresenting(id);
        return;
      }
      const savedStart = frames.store.flowStarts?.[id];
      const startKey = savedStart && item.section.pages.includes(savedStart) ? savedStart : (item.section.pages[0] ?? null);
      setActiveKey(startKey);
      setCanvasMode("live");
    },
    onQuickAction: (id: string, actionId: string) => {
      const item = sectionLayout.laid.find((entry) => entry.section.id === id);
      const action = QUICK_ACTIONS.find((entry) => entry.id === actionId);
      if (item && action) dispatchSendOrSteer("send", action.prompt(item.section.name));
    },
    onGap: (id: string, axis: "x" | "y", value: number) => frames.setSectionGap(id, axis, value),
    onToggleFlow: (id: string) => setHiddenFlows((prev) => ({ ...prev, [id]: !prev[id] })),
    onRebuild: (id: string) => {
      const item = sectionLayout.laid.find((entry) => entry.section.id === id);
      if (!item) return;
      const pages = item.section.pages.flatMap((key) => {
        const placed = designPlaced.find((entry) => entry.key === key);
        const file = designItems.find((entry) => entry.key === key)?.page;
        if (!placed || !file || isVariant(file)) return [];
        const box = frames.store.design?.[key];
        const chosen = box?.size ? `${Math.round(box.size.width)}×${Math.round(box.size.height)}` : box?.width ? `${Math.round(box.width)} wide` : undefined;
        return [{ file, x: placed.x, y: placed.y, moved: box?.x !== undefined && box?.y !== undefined, chosen }];
      });
      dispatchSendOrSteer("send", rebuildPrompt(item.section.name, item.section.kind, pages));
    },
    onFix: (id: string) => {
      const item = sectionLayout.laid.find((entry) => entry.section.id === id);
      if (!item) return;
      dispatchSendOrSteer("send", `Fix the flow issues of the design "${item.section.name}" listed in the project map (broken links, pages nothing links to, pages that lead nowhere). Keep the visual design as it is.`);
    },
    onFixLayout: (id: string) => {
      const item = sectionLayout.laid.find((entry) => entry.section.id === id);
      if (!item) return;
      dispatchSendOrSteer(
        "send",
        `Fix the layout issues of the design "${item.section.name}" listed in the project map: content that does not fit its frame. Follow HOW TO FIX LAYOUT ISSUES, keep the visual style, and check each page you change with mcp__kanvas__page_check.`,
      );
    },
  };

  const zoomSelection = () => {
    if (canvasMode === "frame" && selectedDesignSection) {
      const { rect } = selectedDesignSection;
      canvas.current?.focus({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
      return;
    }
    if (canvasMode === "frame") {
      if (selectedDesignChild && selectedDesignFrame) {
        canvas.current?.focus({
          x: selectedDesignFrame.x + selectedDesignChild.x,
          y: selectedDesignFrame.y + selectedDesignChild.y,
          width: selectedDesignChild.width,
          height: selectedDesignChild.height,
        });
        return;
      }
      if (selectedDesignFrame) {
        canvas.current?.focus({
          x: selectedDesignFrame.x,
          y: selectedDesignFrame.y,
          width: selectedDesignFrame.width,
          height: selectedDesignFrame.height,
        });
        return;
      }
    }
    const page = canvasMode === "frame" ? designPlaced.find((item) => item.key === designPageKey) : undefined;
    if (page) {
      canvas.current?.focus({
        x: page.x - FRAME_PAD,
        y: page.y - FRAME_BAR - FRAME_PAD,
        width: page.width + FRAME_PAD * 2,
        height: page.height + FRAME_BAR + FRAME_PAD * 2,
      });
      return;
    }
    fitAll();
  };

  const fitAll = () => {
    if (canvasMode === "frame" && designScene.frames.length + designPlaced.length > 0) {
      const boxes = [
        ...designScene.frames,
        ...designPlaced.map((item) => ({
          x: item.x - FRAME_PAD,
          y: item.y - FRAME_BAR - FRAME_PAD,
          width: item.width + FRAME_PAD * 2,
          height: item.height + FRAME_BAR + FRAME_PAD * 2,
        })),
      ];
      const minX = Math.min(...boxes.map((f) => f.x));
      const minY = Math.min(...boxes.map((f) => f.y));
      const maxX = Math.max(...boxes.map((f) => f.x + f.width));
      const maxY = Math.max(...boxes.map((f) => f.y + f.height));
      canvas.current?.focus({ x: minX, y: minY, width: maxX - minX, height: maxY - minY });
      return;
    }
    const first = placed[0];
    const last = placed[placed.length - 1];
    if (!first || !last) return;
    const height = Math.max(...placed.map((item) => item.height));
    canvas.current?.focus({ x: first.x, y: 0, width: last.x + last.width - first.x, height });
  };

  // The first time the Design canvas is shown for a project, and its pages have their sizes, it opens on the whole of them (not on the default view).
  const fitAllRef = useRef(fitAll);
  fitAllRef.current = fitAll;
  const designOpened = useRef<string | null>(null);
  useEffect(() => {
    const dir = activeProject?.dir ?? null;
    if (canvasMode !== "frame" || !everyPageMeasured || designPlaced.length === 0 || designOpened.current === dir) return;
    designOpened.current = dir;
    const timer = window.setTimeout(() => fitAllRef.current(), 150);
    return () => window.clearTimeout(timer);
    // `designOpened` makes it once per project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvasMode, everyPageMeasured, designPlaced.length, activeProject?.dir]);

  const addBlank = async (sectionId?: string) => {
    const dir = effectiveCanvasDir;
    if (!dir) return;
    if (sectionId && sectionId !== "other") {
      const targetSection = sections.find((section) => section.id === sectionId);
      if (targetSection) {
        const firstKey = targetSection.pages[0];
        const firstItem = firstKey ? designItems.find((entry) => entry.key === firstKey) : undefined;
        const firstHtml = firstItem?.page ? preview.htmls[firstItem.page] : undefined;
        const firstExact = firstKey ? exact[firstKey] : undefined;
        const device = firstHtml ? deviceFromHtml(firstHtml) : undefined;
        const preset = firstExact
          ? { name: targetSection.name, width: firstExact.width, height: firstExact.height }
          : targetSection.kind === "app"
            ? { name: "Mobile", width: 393, height: 852 }
            : device
              ? { name: device.label, width: device.width, height: device.id === "mobile" ? 852 : device.id === "tablet" ? 1024 : 900 }
              : { name: "Desktop", width: 1440, height: 900 };
        if (createBlankHtmlPage(preset, "live", { targetSectionId: sectionId, forceJoin: true })) return;
      }
    }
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
  // The agent has just finished: it may have written an image or a stylesheet next to the pages.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !agentRunning) recheckAssets();
    wasRunning.current = agentRunning;
  }, [agentRunning, recheckAssets]);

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
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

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
      const queuedNames = new Set(w.queued.flatMap((q) => q.attachments ?? []));
      const stale = Object.keys(prev).filter(
        (name) => !w.attachments.includes(name) && !queuedNames.has(name),
      );
      if (stale.length === 0) return prev;
      const next = { ...prev };
      for (const name of stale) {
        URL.revokeObjectURL(next[name]);
        delete next[name];
      }
      return next;
    });
  }, [w.attachments, w.queued]);

  const handleAnnotateAttach = async ({ file, label, description, photo }: AnnotateResult) => {
    const [stored] = await w.attach([file]);
    if (stored !== undefined) {
      const url = URL.createObjectURL(file);
      setAttachThumbs((prev) => ({ ...prev, [stored]: url }));
    }
    let storedPhoto: string | undefined;
    if (photo) {
      [storedPhoto] = await w.attach([photo]);
      if (storedPhoto !== undefined) {
        const url = URL.createObjectURL(photo);
        setAttachThumbs((prev) => ({ ...prev, [storedPhoto as string]: url }));
      }
    }
    setAnnotateDraft({
      nonce: Date.now(),
      label,
      description,
      attachment: stored,
      photo: storedPhoto,
    });
  };

  const canAnnotate = Boolean(activeProject && activeSession);
  useEffect(() => {
    if (!canAnnotate && annotateOpen) setAnnotateOpen(false);
  }, [canAnnotate, annotateOpen]);

  const dispatchSendOrSteer = (mode: "send" | "steer", text: string, contextInfo?: string) => {
    if (!activeProject) return;
    const frameSummary =
      designScene.frames.length > 0
        ? `Vector frames on the canvas (older Design Frame tool): ${designScene.frames
            .map((f) => `${f.id} ("${f.name}", ${Math.round(f.width)}×${Math.round(f.height)} @ ${Math.round(f.x)},${Math.round(f.y)}, ${f.children.length} elements)`)
            .join("; ")}. Use the MCP tools mcp__kanvas__* to read or draw them.`
        : "";
    const urlFrames = placed.filter((p) => p.kind === "url").map((p) => p.url?.url || "empty URL frame");
    const liveStatus = [
      urlFrames.length ? `Live URLs in Live Web: ${urlFrames.join(", ")}.` : "",
      canvasMode === "live" && selectedDesignFrame
        ? `The user is also pointing at a vector Design Frame: id="${selectedDesignFrame.id}", name="${selectedDesignFrame.name}" (${Math.round(selectedDesignFrame.width)}×${Math.round(selectedDesignFrame.height)}). To use its content for an HTML page, call mcp__kanvas__canvas_get_frame.`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    const noteEntries = Object.entries(pageNotes).filter(([, entry]) => entry.text.trim());
    const notesContext = noteEntries.length
      ? [
          "Per-page user notes (saved in canvas.notes.json — ALWAYS read and strictly follow these notes when working on the corresponding HTML page; NEVER overwrite or delete canvas.notes.json):",
          ...noteEntries.map(([pageKey, entry]) =>
            pageKey === currentKey
              ? `- [ACTIVE PAGE] ${pageKey}: ${entry.text.trim()}`
              : `- ${pageKey}: ${entry.text.trim()}`,
          ),
        ].join("\n")
      : "";
    const scopeNote =
      effectiveCanvasDir && effectiveCanvasDir !== activeProject.dir
        ? `Active Canvas subfolder: "${effectiveCanvasDir}" — create, read, and edit HTML pages, DESIGN.md, and assets inside this active folder.`
        : "";
    const modeNote = [
      canvasMode === "frame"
        ? "Active canvas mode: Design (the project's HTML pages, grouped into sections, shown as pictures)."
        : "Active view: Canvas & Prototype (the user is viewing HTML pages in Canvas or Prototype mode).",
      scopeNote,
      DESIGN_RULES,
      FIT_RULES,
      BRIEFING_RULES,
      projectMap,
      notesContext,
      canvasMode === "frame" ? "Vector Design Frames (MCP tools mcp__kanvas__*) are only for editing a vector frame that already exists, when the user asks. Do not read or write kanvas.design.json." : "",
      canvasMode === "frame" ? frameSummary : "",
      liveStatus,
    ]
      .filter(Boolean)
      .join("\n");
    const combinedContext = contextInfo ? `${modeNote}\n${contextInfo}` : modeNote;
    if (activeProject.source === "folder" && !trustedDirs.includes(activeProject.dir)) {
      setPendingTrustSend({ dir: activeProject.dir, text, contextInfo: combinedContext });
      return;
    }
    if (mode === "steer") w.steer(text, combinedContext);
    else w.send(text, combinedContext);
  };

  // Folder the app works in, shown beside the project name; hidden when it only repeats the name.
  /** Fades the workspace out, swaps the project while hidden, then fades it back in. */
  const openWithFade = (projectId: string) => {
    if (projectId === workspace.active) return;
    if (switchTimer.current !== null) window.clearTimeout(switchTimer.current);
    setSwitching(true);
    switchTimer.current = window.setTimeout(() => {
      w.openFile(projectId);
      // Let the new project mount while still transparent, then fade in.
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => setSwitching(false)));
      switchTimer.current = null;
    }, 160);
  };

  const activeProjectView: "concepts" | "repo" =
    activeProject?.source === "folder" ? (projectViews[activeProject.id] ?? "concepts") : "concepts";

  useEffect(() => {
    w.setAgentScope(activeProjectView === "repo" ? "repo" : "concept");
    if (activeProjectView === "repo") setRepoKept(true);
    else if (canvasMode !== "frame") setLiveKept(true);
  }, [activeProjectView, canvasMode, w.setAgentScope]);

  useEffect(() => {
    if (activeProjectView !== "concepts" || canvasMode !== "live" || studioView !== "pages") return;
    const onCanvasKeyDown = (e: KeyboardEvent) => {
      if (pendingTrash) {
        if (e.key === "Escape") {
          e.preventDefault();
          setPendingTrash(null);
        } else if (e.key === "Enter") {
          e.preventDefault();
          const target = pendingTrash;
          setPendingTrash(null);
          void pagesDelete(target.dir, target.files)
            .then(() => {
              setSelectedPageKeys([]);
              if (activeKey && target.files.some((file) => `page:${file}` === activeKey)) {
                setActiveKey(null);
              }
              if (target.sectionId && designSectionId === target.sectionId) {
                setDesignSectionId(null);
              }
              preview.reload();
            })
            .catch((error) => window.alert(String(error)));
        }
        return;
      }
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        setSelectedPageKeys([]);
        setActiveKey(null);
        return;
      }
      if (e.key !== "Backspace" && e.key !== "Delete") return;
      const keys = selectedPageKeys.length > 0 ? selectedPageKeys : activeKey ? [activeKey] : [];
      const files = keys.flatMap((key) => {
        const item = placed.find((entry) => entry.key === key && entry.kind === "design");
        return item?.page ? [item.page] : [];
      });
      const dir = effectiveCanvasDir;
      if (!dir || files.length === 0) return;
      e.preventDefault();
      setPendingTrash({ dir, files });
    };
    window.addEventListener("keydown", onCanvasKeyDown);
    return () => window.removeEventListener("keydown", onCanvasKeyDown);
  }, [activeProjectView, canvasMode, studioView, selectedPageKeys, activeKey, placed, effectiveCanvasDir, pendingTrash]);

  useEffect(() => {
    const prompt = pendingNewCanvasPromptRef.current;
    if (!prompt || !activeProject || !activeSession) return;
    pendingNewCanvasPromptRef.current = null;
    dispatchSendOrSteer("send", prompt);
  }, [activeProject, activeSession]);

  const workDirName = activeProject?.dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  const headerFolder =
    activeProject?.source === "folder" && workDirName && workDirName !== activeProject.title
      ? workDirName
      : null;

  return (
    <div className="app" style={{ ["--sidebar-w" as string]: `${sidebarWidth}px` }}>
      <ErrorToastHost />
      <Sidebar
        collapsed={!sidebarOpen}
        drafts={sidebarItems(workspace, "draft", workspace.active)}
        draftFolders={Object.values(workspace.draftFolders ?? {})}
        folders={sidebarItems(workspace, "folder", workspace.active)}
        projectModes={projectViews}
        userEmail={status?.email}
        userOnline={Boolean(status?.loggedIn)}
        onOpen={(id) => {
          setAllCanvasesOpen(false);
              setDraftsHub(null);
          setNewCanvasOpen(false);
          openWithFade(id);
        }}
        onOpenProjectMode={(projectId, mode) => {
          setAllCanvasesOpen(false);
              setDraftsHub(null);
          setNewCanvasOpen(false);
          setProjectViews((prev) => ({ ...prev, [projectId]: mode }));
          if (mode === "repo") setRepoPaneOpen(true);
          if (workspace.active !== projectId) {
            openWithFade(projectId);
          }
        }}
        onNewDraft={(folderId) => {
          setAllCanvasesOpen(false);
              setDraftsHub(null);
          setNewCanvasOpen(false);
          void w.createDraft(folderId);
        }}
        onRenameDraftFolder={w.renameDraftFolder}
        onMoveDraftToFolder={w.moveDraftToFolder}
        onRenameDraft={w.renameDraft}
        allCanvasesActive={allCanvasesOpen}
        draftsHubFolderId={draftsHub ? draftsHub.folderId : undefined}
        onOpenDrafts={(folderId) => {
          setAllCanvasesOpen(false);
          setNewCanvasOpen(false);
          setDraftsHub({ folderId });
        }}
        newCanvasActive={newCanvasOpen}
        onAllCanvases={() => {
          setNewCanvasOpen(false);
          setDraftsHub(null);
          setAllCanvasesFilter("all");
          setAllCanvasesOpen((v) => !v);
        }}
        onNewCanvas={() => {
          setAllCanvasesOpen(false);
              setDraftsHub(null);
          setNewCanvasOpen(true);
        }}
        onAddProject={() => setAddOpen(true)}
        onDelete={w.removeProject}
        onSettings={() => setAccountOpen((open) => !open)}
        onExpand={() => setSidebarOpen(true)}
        onCollapse={() => setSidebarOpen(false)}
      />
      {sidebarOpen && (
        <ChatResizer
          width={sidebarWidth}
          side="left"
          min={SIDEBAR_MIN}
          limit={() => Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, window.innerWidth - 720))}
          onWidth={setSidebarWidth}
          ariaLabel="Resize sidebar"
          className="sidebar-resizer"
        />
      )}
      <div className={switching ? "main switching" : "main"}>
        <TabStrip
          title={newCanvasOpen ? "New Canvas" : allCanvasesOpen ? "All Canvases" : activeProject?.title ?? null}
          folder={newCanvasOpen || allCanvasesOpen || activeProjectView === "repo" ? null : headerFolder}
          onOpenProject={() => {
            if (!activeProject) return;
            // Added folders work in a subfolder; the project itself is its parent.
            const dir = activeProject.external
              ? activeProject.dir.replace(/[\\/][^\\/]+[\\/]?$/, "")
              : activeProject.dir;
            projectReveal(dir, "").catch((error) => window.alert(String(error)));
          }}
          onOpenFolder={() => {
            if (activeProject) projectReveal(activeProject.dir, "").catch((error) => window.alert(String(error)));
          }}
          toolsRef={setToolbarSlot}
          modeSwitch={null}
          rightSlot={
            newCanvasOpen || allCanvasesOpen ? null : activeProject && activeSession ? (
              activeProject.source === "draft" ? (
                <Button
                  size="lg"
                  variant="secondary"
                  icon="folder"
                  data-tooltip="Pindahkan konsep ini ke folder/repo nyata"
                  onClick={() => setPromoteOpen(true)}
                >
                  Jadikan Project
                </Button>
              ) : activeProjectView === "repo" ? (
                <IconButton
                  size="lg"
                  icon="panelRight"
                  className={repoPaneOpen ? "active" : undefined}
                  aria-pressed={repoPaneOpen}
                  aria-label="Toggle Workspace Panel (Browser, Files, Diff & Git)"
                  data-tooltip="Browser, Files & Git"
                  onClick={() => setRepoPaneOpen((o) => !o)}
                />
              ) : (
                <Button
                  size="lg"
                  variant="secondary"
                  icon="code"
                  data-tooltip="Buka Repo Mode (Agent Chat + Browser, Files & Git)"
                  onClick={() => {
                    setProjectViews((prev) => ({ ...prev, [activeProject.id]: "repo" }));
                    setRepoPaneOpen(true);
                  }}
                >
                  Buka Repo
                </Button>
              )
            ) : null
          }
          chatWidth={
            activeProject && activeSession
              ? activeProjectView === "repo" && !repoPaneOpen
                ? null
                : chatWidth
              : null
          }
          chatSide={chatSide}
          running={w.running}
        />
        {newCanvasOpen ? (
          <NewCanvasView
            onSubmitPrompt={(text) => {
              setNewCanvasOpen(false);
              setAllCanvasesOpen(false);
              setDraftsHub(null);
              pendingNewCanvasPromptRef.current = text;
              void w.createDraft();
            }}
            onBlankCanvas={() => {
              setNewCanvasOpen(false);
              setAllCanvasesOpen(false);
              setDraftsHub(null);
              void w.createDraft();
            }}
            onAllCanvases={() => {
              setNewCanvasOpen(false);
              setAllCanvasesFilter("all");
              setAllCanvasesOpen(true);
            }}
          />
        ) : draftsHub ? (
          <DraftsHub
            drafts={Object.values(workspace.projects).filter((p) => p.source === "draft")}
            folders={Object.values(workspace.draftFolders ?? {})}
            folderId={draftsHub.folderId}
            activeProjectId={null}
            onFolderChange={(folderId) => setDraftsHub({ folderId })}
            onOpenDraft={(id) => {
              setDraftsHub(null);
              setProjectViews((prev) => ({ ...prev, [id]: "concepts" }));
              if (workspace.active !== id) openWithFade(id);
            }}
            onNewDraft={(folderId) => {
              setDraftsHub(null);
              void w.createDraft(folderId);
            }}
            onCreateFolder={w.createDraftFolder}
            onRenameFolder={w.renameDraftFolder}
            onDeleteFolder={w.removeDraftFolder}
            onMoveDraft={w.moveDraftToFolder}
          />
        ) : allCanvasesOpen ? (
          <AllCanvasesView
            projects={Object.values(workspace.projects)}
            draftFolders={Object.values(workspace.draftFolders ?? {})}
            initialFilter={allCanvasesFilter}
            onOpenCanvas={(projectId, dir) => {
              setAllCanvasesOpen(false);
              setDraftsHub(null);
              setNewCanvasOpen(false);
              setCanvasScopeDirs((prev) => ({ ...prev, [projectId]: dir }));
              setProjectViews((prev) => ({ ...prev, [projectId]: "concepts" }));
              setActiveKey(null);
              setSelectedPageKeys([]);
              setDesignSectionId(null);
              setOpenPagesNonce((n) => n + 1);
              if (workspace.active !== projectId) openWithFade(projectId);
            }}
            onNewCanvas={() => {
              setAllCanvasesOpen(false);
              setDraftsHub(null);
              setNewCanvasOpen(true);
            }}
            onOpenDraftFolder={(folderId) => {
              setAllCanvasesOpen(false);
              setDraftsHub({ folderId });
            }}
            onOpenProjectFolder={(projectId, dir) => {
              setAllCanvasesOpen(false);
              setDraftsHub(null);
              setNewCanvasOpen(false);
              setProjectViews((prev) => ({ ...prev, [projectId]: "concepts" }));
              setOpenHub((prev) => ({ nonce: prev.nonce + 1, dir }));
              if (workspace.active !== projectId) openWithFade(projectId);
            }}
          />
        ) : activeProject && activeSession ? (
          <div
            className={chatSide === "right" ? "workspace chat-right" : "workspace"}
            ref={workspaceRef}
            style={{ ["--chat-w" as string]: `${chatWidth}px` }}
          >
            {/* The Design canvas stays mounted (hidden) once it has been opened, so coming back from Live Web or Repo finds its pictures, camera and selection as they were. */}
            {(canvasMode === "frame" || designKept) && (
              <div className="mode-keep" hidden={activeProjectView !== "concepts" || canvasMode !== "frame"}>
              <Canvas
                ref={canvas}
                active={activeProjectView === "concepts" && canvasMode === "frame"}
                menuExtras={(close) => (
                  <>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={showStates}
                      className="canvas-zoom-item"
                      onClick={() => {
                        toggleStates();
                        close();
                      }}
                    >
                      <span>Show page states</span>
                      <kbd>{showStates ? "On" : "Off"}</kbd>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="canvas-zoom-item"
                      onClick={() => {
                        refreshPictures();
                        close();
                      }}
                    >
                      <span>Refresh page pictures</span>
                    </button>
                  </>
                )}
                leftInset={24}
                marqueeMode={designTool === "select"}
                spacePanning={spacePanning}
                onFitAll={fitAll}
                onZoomSelection={zoomSelection}
                onBackgroundClick={() => {
                  setActiveKey(null);
                  setDesignSectionId(null);
                  setDesignPageKey(null);
                  setDesignSelection([]);
                }}
                renderOverlay={(camera) => (
                  <>
                    <SectionLayer part="back" sections={sectionLayout.laid} camera={camera} selectedId={designSectionId} issues={issuesBySection} gaps={gapShares} gapShownFor={[]} hiddenFlows={hiddenFlows} {...sectionHandlers} />
                    <FlowLayer part="back" edges={visibleFlowEdges} pages={flowPages} camera={camera} selectedKey={designPageKey} selectedSectionId={designSectionId} />
                    <PageLayer items={designPlaced} htmls={pageHtmls} stamps={pageStamps} camera={camera} />
                    <FlowLayer part="front" edges={visibleFlowEdges} pages={flowPages} camera={camera} selectedKey={designPageKey} selectedSectionId={designSectionId} />
                    <SectionLayer part="front" sections={sectionLayout.laid} camera={camera} selectedId={designSectionId} issues={issuesBySection} gaps={gapShares} gapShownFor={gapShownFor} hiddenFlows={hiddenFlows} {...sectionHandlers} />
                    <DesignPageChrome
                      items={designPlaced}
                      selectedKey={designPageKey}
                      camera={camera}
                      onWidth={(key, width) => {
                        pushHistory();
                        frames.setDesignBox(key, { width });
                      }}
                      onSize={(key, size) => {
                        pushHistory();
                        frames.setDesignBox(key, { size });
                      }}
                      hoverKey={designHoverKey}
                      onHover={hoverDesignPage}
                      onMove={(key, position) => {
                        pushHistory();
                        // A page put by hand is kept as it would be at the usual gap: the gap adjuster then moves it with the rest.
                        const owner = sectionLayout.laid.find((entry) => entry.section.pages.includes(key));
                        const share = owner ? gapShares[owner.section.id] : undefined;
                        if (!owner || !share || (share.x === 1 && share.y === 1) || position.x === undefined || position.y === undefined) return frames.setDesignBox(key, position);
                        const drawn = owner.section.pages.flatMap((pageKey) => {
                          const page = designPlaced.find((entry) => entry.key === pageKey);
                          return page ? [{ key: pageKey, x: page.x, y: page.y, width: page.width, height: page.height }] : [];
                        });
                        const base = pointBeforeGap(drawn, { key, x: position.x, y: position.y }, share, owner.centred);
                        frames.setDesignBox(key, { ...position, x: Math.round(base.x), y: Math.round(base.y) });
                      }}
                      onSelect={(key) => {
                        setDesignPageKey(key);
                        setDesignSectionId(null);
                        setDesignSelection([]);
                      }}
                      flowByPage={flowByPage}
                      sectionByPage={sectionByPage}
                      onSetFlowStart={(sectionId, pageKey) => {
                        pushHistory();
                        frames.setFlowStart(sectionId, pageKey);
                      }}
                      onPlayFlow={(pageKey) => {
                        setActiveKey(pageKey);
                        setCanvasMode("live");
                      }}
                    />
                  </>
                )}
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
                      if (target.length > 0) {
                        setActiveKey(null);
                        setDesignPageKey(null);
                      }
                    }}
                    onToolChange={setDesignTool}
                    onEmptyPress={(wx, wy) => {
                      setDesignPageKey(null);
                      const hitSection = sectionLayout.laid.find(
                        (item) =>
                          wx >= item.rect.x &&
                          wx <= item.rect.x + item.rect.width &&
                          wy >= item.rect.y &&
                          wy <= item.rect.y + item.rect.height,
                      );
                      setDesignSectionId(hitSection ? hitSection.section.id : null);
                    }}
                  />
                )}
                overlay={
                  <>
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
                      annotateOpen={annotateOpen}
                      onToggleAnnotate={() => setAnnotateOpen((open) => !open)}
                    />
                  </>
                }
              >
                <DesignPages
                  items={designPlaced}
                  htmls={pageHtmls}
                  selectedKey={designPageKey}
                  panning={spacePanning}
                  onSelect={(key) => {
                    setDesignPageKey(key);
                    setDesignSectionId(null);
                    setDesignSelection([]);
                  }}
                  onOpen={(key) => {
                    const item = designPlaced.find((entry) => entry.key === key);
                    const targetKey = item?.page && isVariant(item.page) ? parentFile(item.page) : key;
                    setActiveKey(targetKey);
                    setCanvasMode("live");
                  }}
                  onHover={hoverDesignPage}
                />
              </Canvas>
              </div>
            )}
            {(activeProjectView === "concepts" || liveKept) && (
              <div className="mode-keep" hidden={activeProjectView !== "concepts" || canvasMode === "frame"}>
              <WebStudio
                placed={placed}
                toolbarTarget={activeProjectView === "concepts" ? toolbarSlot : null}
                canvasMode={canvasMode}
                onViewChange={setStudioView}
                onCanvasModeChange={(mode) => {
                  if (mode === "live" && canvasMode === "frame") {
                    const resolveLiveKey = (rawKey: string) => {
                      const item = designPlaced.find((entry) => entry.key === rawKey);
                      return item?.page && isVariant(item.page) ? parentFile(item.page) : rawKey;
                    };
                    const candidates: string[] = [];
                    if (designPageKey) candidates.push(resolveLiveKey(designPageKey));
                    if (selectedDesignSection) {
                      const saved = frames.store.flowStarts?.[selectedDesignSection.section.id];
                      if (saved) candidates.push(resolveLiveKey(saved));
                      for (const pageKey of selectedDesignSection.section.pages) {
                        candidates.push(resolveLiveKey(pageKey));
                      }
                    }
                    const target = candidates.find((k) => placed.some((entry) => entry.key === k));
                    if (target) {
                      setActiveKey(target);
                      setDesignSectionId(null);
                    }
                  }
                  setCanvasMode(mode);
                }}
                htmls={preview.htmls}
                fixedSizes={exact}
                projectDir={effectiveCanvasDir ?? activeProject.dir}
                canvasRootDir={activeProject.dir}
                isDraft={activeProject.source === "draft"}
                folderLabel={
                  activeProject.source === "draft"
                    ? (activeProject.folderId
                        ? workspace.draftFolders?.[activeProject.folderId]?.name ?? "Drafts"
                        : "Drafts")
                    : "Folders"
                }
                onOpenFolderBrowser={
                  activeProject.source === "draft"
                    ? () => {
                        setAllCanvasesOpen(false);
                        setNewCanvasOpen(false);
                        setDraftsHub({ folderId: activeProject.folderId ?? null });
                      }
                    : undefined
                }
                openPagesNonce={openPagesNonce}
                openHubNonce={openHub.nonce}
                hubStartDir={openHub.dir}
                onSelectCanvasDir={(dir) => {
                  setCanvasScopeDirs((prev) => ({ ...prev, [activeProject.id]: dir }));
                  setActiveKey(null);
                  setSelectedPageKeys([]);
                  setDesignSectionId(null);
                }}
                onMoveCanvasDir={(fromDir, toDir) => {
                  setCanvasScopeDirs((prev) => {
                    const next = { ...prev };
                    for (const [pid, cur] of Object.entries(next)) {
                      if (cur === fromDir) next[pid] = toDir;
                      else if (cur.startsWith(`${fromDir}/`)) next[pid] = `${toDir}${cur.slice(fromDir.length)}`;
                    }
                    return next;
                  });
                  try {
                    const orderKey = "kanvas.pagesOrder.v1:";
                    const savedOrder = localStorage.getItem(`${orderKey}${fromDir}`);
                    if (savedOrder) {
                      localStorage.setItem(`${orderKey}${toDir}`, savedOrder);
                      localStorage.removeItem(`${orderKey}${fromDir}`);
                    }
                    const sceneRaw = localStorage.getItem("kanvas.designScene.v1");
                    if (sceneRaw) {
                      const sceneMap = JSON.parse(sceneRaw) as Record<string, unknown>;
                      if (sceneMap[fromDir]) {
                        sceneMap[toDir] = sceneMap[fromDir];
                        delete sceneMap[fromDir];
                        localStorage.setItem("kanvas.designScene.v1", JSON.stringify(sceneMap));
                      }
                    }
                  } catch {
                    // ignore storage migration errors
                  }
                }}
                selectedKey={currentKey}
                selectedKeys={selectedPageKeys}
                selectedSectionId={designSectionId}
                sections={sections}
                thumbs={pageThumbs}
                pageNotes={pageNotes}
                onSaveNote={(key, text) => {
                  const targetDir = effectiveCanvasDir ?? activeProject.dir;
                  const trimmed = text.trim();
                  setPageNotes((prev) => {
                    const next = { ...prev };
                    if (trimmed) {
                      next[key] = { text: trimmed, updatedAt: new Date().toISOString() };
                    } else {
                      delete next[key];
                    }
                    void projectNotesWrite(targetDir, next);
                    return next;
                  });
                }}
                flowEdges={visibleFlowEdges}
                flowPages={flowPages}
                flowStarts={frames.store.flowStarts}
                flowIssues={issuesBySection}
                onFixFlow={sectionHandlers.onFix}
                layoutIssues={layoutBySection}
                onFixLayout={sectionHandlers.onFixLayout}
                onRebuildFlow={sectionHandlers.onRebuild}
                onQuickAction={sectionHandlers.onQuickAction}
                onDeleteSection={(sectionId, files) => {
                  const dir = effectiveCanvasDir;
                  if (!dir || files.length === 0) return;
                  const section = sections.find((s) => s.id === sectionId);
                  setPendingTrash({ dir, files, sectionId, label: section?.name });
                }}
                annotateOpen={annotateOpen}
                onSelect={(key) => {
                  setContextDismissed(false);
                  setActiveKey(key);
                  setDesignSectionId(null);
                  setDesignSelection([]);
                }}
                onSelectKeys={(keys) => {
                  setContextDismissed(false);
                  setSelectedPageKeys(keys);
                }}
                onSelectSection={(sectionId) => {
                  setContextDismissed(true);
                  setActiveKey(null);
                  setSelectedPageKeys([]);
                  setDesignSectionId(sectionId);
                  setDesignSelection([]);
                }}
                onClearSelection={() => {
                  setContextDismissed(true);
                  setActiveKey(null);
                  setSelectedPageKeys([]);
                  setDesignSectionId(null);
                  setDesignSelection([]);
                }}
                onToggleAnnotate={() => setAnnotateOpen((open) => !open)}
                onUrl={frames.setUrl}
                onAddBlank={(sectionId) => void addBlank(sectionId)}
                onCreatePage={(size) => createBlankHtmlPage(size, "live", { forceNewSection: true })}
                onAddUrl={addUrl}
                onAnnotateElement={(target) => {
                  setAnnotateTarget(target);
                  setAnnotateOpen(true);
                }}
                onReloadPreview={preview.reload}
              />
              {studioView === "preview" && (
                <PageRail
                  pages={placed.filter((item) => item.kind === "design")}
                  sections={sections}
                  activeKey={currentKey}
                  thumbs={pageThumbs}
                  onSelect={(key) => {
                    setActiveKey(key);
                    setDesignSelection([]);
                  }}
                />
              )}
              </div>
            )}
            {!(activeProjectView === "repo" && !repoPaneOpen) && (
              <ChatResizer
                width={chatWidth}
                side={chatSide}
                min={CHAT_MIN}
                limit={() =>
                  Math.min(CHAT_MAX, (workspaceRef.current?.clientWidth ?? CHAT_MAX) - CANVAS_MIN)
                }
                onWidth={setChatWidth}
              />
            )}
            <ChatPane
                  width={activeProjectView === "repo" && !repoPaneOpen ? undefined : chatWidth}
                  fullWidth={activeProjectView === "repo" && !repoPaneOpen}
                  side={chatSide}
                  onToggleSide={() => setChatSide((prev) => (prev === "left" ? "right" : "left"))}
                  projectDir={
                    activeProjectView === "repo"
                      ? (activeSession.worktreeDir ?? activeProject.repoDir ?? activeProject.dir)
                      : activeProject.dir
                  }
                  projectKind={activeProject.source}
                  repoMode={activeProjectView === "repo"}
                  worktreeBranch={activeSession.branch}
                  onSelectCheckout={() => {
                    if (!activeSession.worktreeDir) return;
                    const baseRepo = activeProject.repoDir ?? activeProject.dir;
                    const oldWt = activeSession.worktreeDir;
                    w.setSessionWorktree(activeSession.id, undefined, undefined);
                    void gitWorktreeRemove(baseRepo, oldWt, false).catch(() => {
                      // Leave dirty worktree on disk if uncommitted changes exist.
                    });
                  }}
                  onCreateWorktree={async () => {
                    try {
                      const baseRepo = activeProject.repoDir ?? activeProject.dir;
                      const wt = await gitWorktreeAdd(baseRepo);
                      w.setSessionWorktree(activeSession.id, wt.worktreeDir, wt.branch);
                    } catch (err) {
                      notifyError("Gagal membuat worktree", String(err));
                    }
                  }}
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
                  queued={w.queued}
                  selectedFrames={activeProjectView === "concepts" ? selectedFrames : []}
                  onClearSelectedFrame={() => {
                    setActiveKey(null);
                    setDesignPageKey(null);
                    setDesignSectionId(null);
                    setDesignSelection([]);
                    setContextDismissed(true);
                  }}
                  externalThumbs={attachThumbs}
                  hideComposer={false}
                  draft={composerDraft}
                  onDraftChange={setComposerDraft}
                  annotateTags={annotateTags}
                  onAnnotateTagsChange={setAnnotateTags}
                  annotateDraft={annotateDraft}
                  onSelect={w.setSelection}
                  onAddProvider={addProvider}
                  onEffort={w.setEffort}
                  onPermission={w.setPermission}
                  onAttach={w.attach}
                  onDetach={w.detach}
                  onRefreshStatus={() => void refreshStatus()}
                  onRetry={w.retryLast}
                  onRemoveQueued={w.removeQueued}
                  onSendQueuedNow={w.sendQueuedNow}
                  onSteer={(text, contextInfo) => dispatchSendOrSteer("steer", text, contextInfo)}
                  onSend={(text, contextInfo) => dispatchSendOrSteer("send", text, contextInfo)}
                  onStop={w.stop}
                  onNewSession={() => void w.newSession()}
                  onSelectSession={w.selectSession}
                  onRenameSession={w.renameSession}
                  onGenerateTitle={w.generateSessionTitle}
                  onAnswer={w.answer}
                  onSubmitAnswers={w.submitAnswers}
                  onSaveAssets={w.saveAssets}
                  onSkip={w.skipQuestions}
                />
            {((activeProjectView === "repo" && repoPaneOpen) || repoKept) && (
              <div className="mode-keep" hidden={activeProjectView !== "repo" || !repoPaneOpen}>
              <RepoWorkspacePane
                repoDir={activeSession.worktreeDir ?? activeProject.repoDir ?? activeProject.dir}
                active={activeProjectView === "repo" && repoPaneOpen}
                toolbarTarget={activeProjectView === "repo" && repoPaneOpen ? toolbarSlot : null}
                annotateOpen={annotateOpen}
                onToggleAnnotate={() => setAnnotateOpen((open) => !open)}
                activeModel={w.selection.model}
                runningAgent={w.running}
                onBuildInRepo={() => {
                  w.setAgentScope("repo");
                  dispatchSendOrSteer(
                    "send",
                    `Implementasikan desain dari folder _canvas/ ke kode aplikasi utama di repository ini. Baca file HTML di _canvas/ serta DESIGN.md dan canvas.notes.json (jika ada), pelajari package.json dan struktur src/ repo ini, lalu bangun komponen dan halaman aslinya secara rapi dan responsif.`,
                  );
                }}
                onClose={() => setRepoPaneOpen(false)}
              />
              </div>
            )}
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
          onNew={w.createFolder}
          onCloned={async (folder) => {
            await w.syncFolders();
            w.openFile(folder.dir);
          }}
        />
      )}
      {promoteOpen && activeProject && activeProject.source === "draft" && (
        <PromoteConceptDialog
          concept={activeProject}
          existingProjects={Object.values(workspace.projects).filter((p) => p.source === "folder")}
          onClose={() => setPromoteOpen(false)}
          onPromoted={async (folder, moved) => {
            const oldId = activeProject.id;
            await w.syncFolders();
            if (moved) void w.removeProject(oldId);
            w.openFile(folder.dir);
          }}
          onHandedOff={(targetProject, conceptsSubdir) => {
            setProjectViews((prev) => ({ ...prev, [targetProject.id]: "repo" }));
            setRepoPaneOpen(true);
            w.openFile(targetProject.id);
            w.setAgentScope("repo");
            setComposerDraft(
              `Implementasikan desain yang baru saja disalin ke ${conceptsSubdir} ke dalam codebase repository utama ini. Baca HTML & DESIGN.md di folder tersebut serta package.json repo, lalu bangun komponen aslinya.`,
            );
          }}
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
        <SettingsDialog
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
          defaultMode={activeProjectView === "concepts" && canvasMode === "frame" ? "region" : "element"}
          initial={annotateTarget}
          onClose={() => setAnnotateOpen(false)}
          onAttach={handleAnnotateAttach}
          onPanBy={canvasMode === "frame" ? (dx, dy) => canvas.current?.panBy(dx, dy) : undefined}
        />
      )}
      {presenting !== null && presentedDeck && (
        <Presentation name={presentedDeck.section.name} slides={presentedDeck.slides} onClose={() => setPresenting(null)} />
      )}
      {pendingTrash && (
        <div className="ws-confirm-backdrop" onClick={() => setPendingTrash(null)}>
          <div className="ws-confirm-dialog" role="alertdialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="ws-confirm-head">
              <div className="ws-confirm-icon" aria-hidden="true">
                <Icon name="trash" size={18} />
              </div>
              <div className="ws-confirm-copy">
                <h3 className="ws-confirm-title">Move to Trash?</h3>
                <p className="ws-confirm-desc">
                  {pendingTrash.label
                    ? `Move all ${pendingTrash.files.length} ${pendingTrash.files.length === 1 ? "design" : "designs"} in "${pendingTrash.label}" to .trash?`
                    : pendingTrash.files.length === 1
                      ? `Move "${pendingTrash.files[0]}" to .trash?`
                      : `Move ${pendingTrash.files.length} selected designs to .trash?`}
                </p>
                <p className="ws-confirm-sub">Files are kept in .trash and can be restored anytime.</p>
              </div>
            </div>
            <div className="ws-confirm-actions">
              <button type="button" className="ws-confirm-btn" onClick={() => setPendingTrash(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="ws-confirm-btn danger"
                autoFocus
                onClick={() => {
                  const target = pendingTrash;
                  setPendingTrash(null);
                  void pagesDelete(target.dir, target.files)
                    .then(() => {
                      setSelectedPageKeys([]);
                      if (activeKey && target.files.some((file) => `page:${file}` === activeKey)) {
                        setActiveKey(null);
                      }
                      if (target.sectionId && designSectionId === target.sectionId) {
                        setDesignSectionId(null);
                      }
                      preview.reload();
                    })
                    .catch((error) => window.alert(String(error)));
                }}
              >
                Move to Trash
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
