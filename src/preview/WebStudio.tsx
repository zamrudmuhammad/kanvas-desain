import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { proxyUrl, writeProjectHtml } from "../agent";
import type { AnnotateTarget } from "../annotate/AnnotateOverlay";
import { useLang } from "../i18n";
import { Icon, type IconName } from "../icons";
import { deviceFromHtml, type PlacedFrame } from "./frames";
import type { Thumb } from "./pageThumbs";
import type { FlowEdge, FlowPage } from "../flow/graph";
import { QUICK_ACTIONS } from "../flow/instructions";
import { useDismiss } from "../chat/useDismiss";
import { PagesFlowTree } from "./PagesFlowTree";
import { CanvasHub } from "./CanvasHub";
import { CanvasStarter } from "./CanvasStarter";
import { SizePicker, type PickedSize } from "../flow/SizePicker";
import { PageCardThumb } from "./PageCardThumb";
import { BUTTON_ICON, Button, IconButton, Segmented } from "../ui/Button";
import { PageCardSize } from "./PageCardSize";
import { PageMap } from "./PageMap";
import { attachInlineTextEditor } from "./inlineTextEdit";
import { StylesPanel } from "../design-system";
import { stateOfLink, withStateRuntime } from "../flow/states";
import { useInlinedHtml } from "./assetInline";
import { prepareFrameHtml } from "./motion";

type ViewportMode = "desktop" | "tablet" | "mobile";
export type StudioView = "hub" | "preview" | "pages" | "styles" | "code";
type PanelTab = Exclude<StudioView, "preview" | "hub">;

function shortDir(dir: string): string {
  const parts = dir.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return parts.join("/") || dir;
  return parts.slice(-2).join("/");
}

function canvasPathParts(projectDir: string, canvasRootDir?: string): string[] {
  if (canvasRootDir && projectDir.startsWith(canvasRootDir)) {
    const rootName = canvasRootDir.split(/[\\/]/).filter(Boolean).pop() ?? "_canvas";
    const rel = projectDir.slice(canvasRootDir.length).replace(/^[\\/]+/, "");
    const relParts = rel ? rel.split(/[\\/]/).filter(Boolean) : [];
    return [rootName, ...relParts];
  }
  return shortDir(projectDir).split("/").filter(Boolean);
}

function realPathLabel(dir: string): string {
  return dir.replace(/^\/(Users|home)\/[^/]+/, "~");
}

const STUDIO_TABS: { id: PanelTab; label: string; icon: IconName }[] = [
  { id: "pages", label: "Canvas", icon: "frame" },
  { id: "styles", label: "Styles", icon: "sliders" },
  { id: "code", label: "Code", icon: "code" },
];

interface WebStudioProps {
  placed: PlacedFrame[];
  /** Header slot where the Live Web toolbar is rendered. */
  toolbarTarget: HTMLElement | null;
  htmls: Record<string, string>;
  /** Pages with an exact size (a slide, an ad): shown at that size, scaled to fit. */
  fixedSizes: Record<string, { width: number; height: number }>;
  projectDir: string;
  canvasRootDir?: string;
  isDraft?: boolean;
  folderLabel?: string;
  onOpenFolderBrowser?: () => void;
  /** Bumped to open the folder browser, starting at `hubStartDir`. */
  openHubNonce?: number;
  hubStartDir?: string;
  openPagesNonce?: number;
  onSelectCanvasDir?: (dir: string) => void;
  onMoveCanvasDir?: (fromDir: string, toDir: string) => void;
  selectedKey: string | null;
  selectedKeys?: string[];
  selectedSectionId?: string | null;
  annotateOpen: boolean;
  onSelect: (key: string) => void;
  onSelectKeys?: (keys: string[]) => void;
  onSelectSection?: (sectionId: string) => void;
  onClearSelection?: () => void;
  onToggleAnnotate: () => void;
  onUrl: (id: string, url: string) => void;
  onAddBlank: (sectionId?: string) => void;
  onCreatePage?: (size: PickedSize) => void;
  onAddUrl: () => void;
  onReloadPreview: () => void;
  /** The star on an element of the prototype: opens the annotation on it (see AnnotateOverlay). */
  onAnnotateElement?: (target: AnnotateTarget) => void;
  sections?: { id: string; name: string; pages: string[] }[];
  thumbs?: Record<string, Thumb>;
  pageNotes?: Record<string, { text: string; updatedAt: string }>;
  onSaveNote?: (key: string, text: string) => void;
  flowEdges?: FlowEdge[];
  flowPages?: FlowPage[];
  flowStarts?: Record<string, string>;
  flowIssues?: Record<string, number>;
  onFixFlow?: (sectionId: string) => void;
  /** Pages per section whose content does not fit its frame (see flow/layoutCheck.ts). */
  layoutIssues?: Record<string, number>;
  onFixLayout?: (sectionId: string) => void;
  onRebuildFlow?: (sectionId: string) => void;
  onQuickAction?: (sectionId: string, actionId: string) => void;
  onDeleteSection?: (sectionId: string, files: string[]) => void;
  canvasMode?: "frame" | "live";
  onCanvasModeChange?: (mode: "frame" | "live") => void;
  onViewChange?: (view: StudioView) => void;
}

const VIEWPORT_WIDTHS: Record<ViewportMode, string> = {
  desktop: "100%",
  /* An iPad Pro 11" screen (834 wide) plus its outline: 14px of bezel and a 2px stroke on each side. */
  tablet: "866px",
  /* An iPhone Pro Max screen (440 wide) plus its outline: 10px of bezel and a 2px stroke on each side. */
  mobile: "464px",
};

function SortableGridPageCard({
  id,
  groupId,
  className,
  ariaSelected,
  onClick,
  onDoubleClick,
  children,
}: {
  id: string;
  groupId: string;
  className: string;
  ariaSelected: boolean;
  onClick: (event: MouseEvent) => void;
  onDoubleClick: (event: MouseEvent) => void;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    data: { groupId },
  });
  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition: transition ?? "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      aria-selected={ariaSelected}
      data-page-key={id}
      className={isDragging ? `${className} dragging-slot` : className}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      {...attributes}
      {...listeners}
      role="option"
    >
      {children}
    </div>
  );
}

const PAGES_ORDER_STORAGE_PREFIX = "kanvas.pagesOrder.v1:";

interface PagesOrderState {
  sections: string[];
  pages: Record<string, string[]>;
}

function loadPagesOrder(projectDir: string): PagesOrderState {
  try {
    const raw = localStorage.getItem(`${PAGES_ORDER_STORAGE_PREFIX}${projectDir}`);
    if (!raw) return { sections: [], pages: {} };
    const parsed = JSON.parse(raw) as Partial<PagesOrderState>;
    return {
      sections: Array.isArray(parsed.sections) ? parsed.sections : [],
      pages: parsed.pages && typeof parsed.pages === "object" ? parsed.pages : {},
    };
  } catch {
    return { sections: [], pages: {} };
  }
}

function applyOrderByKey<T>(items: T[], order: string[] | undefined, getKey: (item: T) => string): T[] {
  if (!order || order.length === 0 || items.length < 2) return items;
  const rank = new Map(order.map((k, idx) => [k, idx]));
  return [...items].sort((a, b) => {
    const ra = rank.get(getKey(a));
    const rb = rank.get(getKey(b));
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  });
}

const PAGES_ZOOM_PERCENTS = [
  75, 80, 85, 90, 95, 100, 105, 110, 115, 120, 125, 130, 135, 140, 145, 150, 155, 160, 165, 170, 175, 180, 185, 190, 195, 200,
] as const;

const PAGES_ZOOM_DEFAULT = PAGES_ZOOM_PERCENTS.indexOf(100);

/** Card width at 100% before the panel is measured; the real base fits the panel (see `fitBase`). */
const PAGES_FIT_FALLBACK = 320;

/** Card padding and borders around the page picture (8px padding and 1px border each side, plus the picture's 1px border). */
const PAGES_CARD_CHROME = 20;

const PAGES_ZOOM_STEPS = PAGES_ZOOM_PERCENTS.map((pct) => ({
  label: `${pct}%`,
  pct,
  cardW: Math.round((PAGES_FIT_FALLBACK * pct) / 100),
  gridGap: Math.round((14 * pct) / 100),
  treeGap: Math.round((64 * pct) / 100),
  treeRowGap: Math.round((20 * pct) / 100),
}));

const VIEWPORT_OPTIONS: { mode: ViewportMode; label: string; icon: IconName }[] = [
  { mode: "desktop", label: "Desktop", icon: "monitor" },
  { mode: "tablet", label: "Tablet", icon: "tablet" },
  { mode: "mobile", label: "Mobile", icon: "smartphone" },
];

export function WebStudio({
  placed,
  toolbarTarget,
  htmls,
  fixedSizes,
  projectDir,
  canvasRootDir,
  isDraft = false,
  folderLabel,
  onOpenFolderBrowser,
  openPagesNonce = 0,
  openHubNonce = 0,
  hubStartDir,
  onSelectCanvasDir,
  onMoveCanvasDir,
  selectedKey,
  selectedKeys = [],
  selectedSectionId = null,
  annotateOpen,
  onSelect,
  onSelectKeys,
  onSelectSection,
  onClearSelection,
  onToggleAnnotate,
  onUrl,
  onAddBlank,
  onCreatePage,
  onAddUrl,
  onReloadPreview,
  onAnnotateElement,
  sections,
  thumbs,
  pageNotes,
  onSaveNote,
  flowEdges = [],
  flowPages = [],
  flowStarts,
  flowIssues = {},
  onFixFlow,
  layoutIssues = {},
  onFixLayout,
  onRebuildFlow,
  onQuickAction,
  onDeleteSection,
  canvasMode = "live",
  onCanvasModeChange,
  onViewChange,
}: WebStudioProps) {
  const { tr } = useLang();
  /** What does not fit its frame, per page (measured with the page, see flow/layoutCheck.ts). */
  const layoutOf = useMemo(() => new Map(flowPages.map((page) => [page.key, page.layout])), [flowPages]);
  const [viewport, setViewport] = useState<ViewportMode>("desktop");
  const [view, setView] = useState<StudioView>(() => (isDraft ? "pages" : "hub"));

  useEffect(() => {
    if (isDraft && view === "hub") setView("pages");
  }, [isDraft, view]);

  useEffect(() => {
    if (openPagesNonce > 0) setView("pages");
  }, [openPagesNonce]);

  useEffect(() => {
    if (openHubNonce > 0 && !isDraft) setView("hub");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openHubNonce]);

  useEffect(() => {
    onViewChange?.(view);
  }, [view, onViewChange]);
  const [pagesView, setPagesView] = useState<"grid" | "tree">("grid");
  const [pagesZoomIdx, setPagesZoomIdx] = useState(PAGES_ZOOM_DEFAULT);
  const [liveCardKey, setLiveCardKey] = useState<string | null>(null);
  const anchorKeyRef = useRef<string | null>(selectedKey);
  const [pagesOrder, setPagesOrder] = useState<PagesOrderState>(() => loadPagesOrder(projectDir));
  const [activeGridDrag, setActiveGridDrag] = useState<{ key: string; groupId: string } | null>(null);
  const dndSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [pagesKept, setPagesKept] = useState(false);

  useEffect(() => {
    setPagesOrder(loadPagesOrder(projectDir));
  }, [projectDir]);

  const prevProjectDirRef = useRef(projectDir);
  const prevPlacedKeysRef = useRef<Set<string>>(new Set(placed.map((p) => p.key)));
  const shouldScrollNewDesignRef = useRef(false);
  const scrollTargetKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const dirChanged = prevProjectDirRef.current !== projectDir;
    prevProjectDirRef.current = projectDir;
    const prevKeys = prevPlacedKeysRef.current;
    const nextKeys = new Set(placed.map((p) => p.key));
    prevPlacedKeysRef.current = nextKeys;
    if (dirChanged) {
      shouldScrollNewDesignRef.current = false;
      scrollTargetKeyRef.current = null;
      return;
    }
    const addedKey = placed.find((p) => p.kind === "design" && !prevKeys.has(p.key))?.key ?? null;
    if (addedKey && shouldScrollNewDesignRef.current) {
      shouldScrollNewDesignRef.current = false;
      scrollTargetKeyRef.current = addedKey;
    }
  }, [projectDir, placed]);

  useEffect(() => {
    if (view !== "pages") return;
    const targetKey = scrollTargetKeyRef.current;
    if (!targetKey || !fullpageRef.current) return;
    const raf = requestAnimationFrame(() => {
      const card = Array.from(
        fullpageRef.current?.querySelectorAll<HTMLElement>("[data-page-key]") ?? [],
      ).find((el) => el.dataset.pageKey === targetKey);
      if (!card) return;
      scrollTargetKeyRef.current = null;
      const section = card.closest<HTMLElement>(".ws-pages-group");
      (section ?? card).scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => cancelAnimationFrame(raf);
  }, [view, placed, selectedKey]);

  const updatePagesOrder = (updater: (prev: PagesOrderState) => PagesOrderState) => {
    setPagesOrder((prev) => {
      const next = updater(prev);
      try {
        localStorage.setItem(`${PAGES_ORDER_STORAGE_PREFIX}${projectDir}`, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };
  useEffect(() => {
    if (view === "pages") setPagesKept(true);
    else setLiveCardKey(null);
  }, [view]);
  const [quickMenu, setQuickMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const quickMenuRef = useRef<HTMLDivElement>(null);
  const quickBtnRef = useRef<HTMLElement | null>(null);
  useDismiss(quickMenu !== null, quickMenuRef, () => setQuickMenu(null), quickBtnRef);
  const [noteEditor, setNoteEditor] = useState<{ key: string; x: number; y: number } | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const notePopRef = useRef<HTMLDivElement>(null);
  const noteBtnRef = useRef<HTMLElement | null>(null);
  const [sizePickerPos, setSizePickerPos] = useState<{ bottom: number; right: number } | null>(null);
  const addFabRef = useRef<HTMLButtonElement>(null);
  const sizePopRef = useRef<HTMLDivElement>(null);
  useDismiss(sizePickerPos !== null, sizePopRef, () => setSizePickerPos(null), addFabRef);
  useDismiss(noteEditor !== null, notePopRef, () => setNoteEditor(null), noteBtnRef);

  const openNoteEditor = (key: string, anchorEl: HTMLElement) => {
    const r = anchorEl.getBoundingClientRect();
    noteBtnRef.current = anchorEl;
    setNoteDraft(pageNotes?.[key]?.text ?? "");
    setNoteEditor({
      key,
      x: Math.min(window.innerWidth - 300, Math.max(12, r.right - 280)),
      y: Math.min(window.innerHeight - 230, r.bottom + 8),
    });
  };
  const [urlDraft, setUrlDraft] = useState("");
  const [proxiedSrc, setProxiedSrc] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [frameLoads, setFrameLoads] = useState(0);
  const [stageEl, setStageEl] = useState<HTMLElement | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [textEditMode, setTextEditMode] = useState(false);
  const [fitStage, setFitStage] = useState(true);
  const [navHistory, setNavHistory] = useState<string[]>([]);
  const [navIndex, setNavIndex] = useState(-1);
  const [urlMenuOpen, setUrlMenuOpen] = useState(false);
  const [recentKeys, setRecentKeys] = useState<string[]>([]);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  /** The state a link asked for, to be given to the page it opens once that has loaded. */
  const pendingState = useRef<string | undefined>(undefined);
  const urlFormRef = useRef<HTMLFormElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const fullpageRef = useRef<HTMLDivElement>(null);
  /**
   * Card width at 100% zoom, fitted to the panel: as wide as a few columns allow, but never so wide that the
   * tallest page (smallest width/height ratio, e.g. a phone screen) is taller than the visible area, and never wider
   * than the narrowest page itself: a page scaled past its own size is drawn blurry by the web view.
   */
  const [fitBase, setFitBase] = useState(PAGES_FIT_FALLBACK);
  const { minPageAspect, minPageWidth } = useMemo(() => {
    let minAspect = Infinity;
    let minWidth = Infinity;
    for (const item of placed) {
      if (item.kind !== "design") continue;
      // The size a card really shows (same order as `renderCardInner`): a phone page is 440 wide even when its placed frame says 1440.
      const fixed = fixedSizes[item.key];
      const dev = deviceFromHtml(item.page ? htmls[item.page] : undefined);
      const w = fixed?.width ?? thumbs?.[item.key]?.width ?? dev?.width ?? item.width;
      const h = fixed?.height ?? thumbs?.[item.key]?.height ?? item.height;
      if (w > 0 && h > 0) {
        minAspect = Math.min(minAspect, w / h);
        minWidth = Math.min(minWidth, w);
      }
    }
    return {
      minPageAspect: Number.isFinite(minAspect) ? minAspect : 16 / 9,
      minPageWidth: Number.isFinite(minWidth) ? minWidth : Infinity,
    };
  }, [placed, fixedSizes, htmls, thumbs]);
  useLayoutEffect(() => {
    const el = fullpageRef.current;
    if (!el || view !== "pages") return;
    const compute = () => {
      // Panel padding plus room for the floating tool rail on the left (the grid is centred, so both sides).
      const availW = el.clientWidth - 40 - 120;
      // Panel padding, the section header above the cards and the name row under each card.
      const availH = el.clientHeight - 40 - 72;
      if (availW <= 0 || availH <= 0) return;
      const gap = 14;
      const target = 440;
      const cols = Math.max(1, Math.floor((availW + gap) / (target + gap)));
      const widthFit = (availW - (cols - 1) * gap) / cols;
      const heightFit = (availH - 36) * minPageAspect;
      const next = Math.round(Math.max(180, Math.min(760, widthFit, heightFit, minPageWidth + PAGES_CARD_CHROME)));
      setFitBase((prev) => (Math.abs(prev - next) < 2 ? prev : next));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [minPageAspect, minPageWidth, view]);
  const cardWAt = (idx: number) => Math.round((fitBase * PAGES_ZOOM_STEPS[idx].pct) / 100);
  const pagesScrollTopRef = useRef<number>(0);
  const zoomAccumRef = useRef<number>(0);
  const zoomAnchorRef = useRef<{
    prevCardW: number;
    clientX: number | null;
    clientY: number | null;
    targetX: number;
    targetY: number;
    cardEl: HTMLElement | null;
    fracX: number;
    fracY: number;
    treeOffsets: Array<{ el: HTMLElement; contentLeft: number; anchorX: number }>;
  } | null>(null);
  const skipBlurCommitRef = useRef(false);

  const stepPagesZoom = (nextIdxOrFn: number | ((idx: number) => number), clientX: number | null = null, clientY: number | null = null) => {
    setPagesZoomIdx((prevIdx) => {
      const nextIdx = typeof nextIdxOrFn === "function" ? nextIdxOrFn(prevIdx) : nextIdxOrFn;
      const clamped = Math.min(PAGES_ZOOM_STEPS.length - 1, Math.max(0, nextIdx));
      if (clamped !== prevIdx && !zoomAnchorRef.current) {
        const fp = fullpageRef.current;
        let cardEl: HTMLElement | null = null;
        let fracX = 0.5;
        let fracY = 0.5;
        let targetX = clientX ?? 0;
        let targetY = clientY ?? 0;
        if (fp) {
          const fpRect = fp.getBoundingClientRect();
          targetX = clientX ?? fpRect.left + fp.clientWidth / 2;
          targetY = clientY ?? fpRect.top + fp.clientHeight / 2;
          const hit = document.elementFromPoint(targetX, targetY)?.closest<HTMLElement>(".ws-page-card");
          if (hit && fp.contains(hit)) {
            cardEl = hit;
          } else {
            let bestDist = Infinity;
            fp.querySelectorAll<HTMLElement>(".ws-page-card").forEach((card) => {
              const r = card.getBoundingClientRect();
              const cx = Math.max(r.left, Math.min(targetX, r.right));
              const cy = Math.max(r.top, Math.min(targetY, r.bottom));
              const dist = Math.hypot(cx - targetX, cy - targetY);
              if (dist < bestDist) {
                bestDist = dist;
                cardEl = card;
              }
            });
          }
          if (cardEl) {
            const r = cardEl.getBoundingClientRect();
            if (r.width > 0) fracX = (targetX - r.left) / r.width;
            if (r.height > 0) fracY = (targetY - r.top) / r.height;
          }
        }
        const treeOffsets: Array<{ el: HTMLElement; contentLeft: number; anchorX: number }> = [];
        if (fp) {
          fp.querySelectorAll<HTMLElement>(".ws-tree-scroll").forEach((tree) => {
            const tRect = tree.getBoundingClientRect();
            const board = tree.querySelector<HTMLElement>(".ws-tree-board");
            const bRect = board?.getBoundingClientRect();
            const contentLeft = bRect ? bRect.left - tRect.left : -tree.scrollLeft;
            const anchorX = clientX !== null ? clientX - tRect.left : tree.clientWidth / 2;
            treeOffsets.push({ el: tree, contentLeft, anchorX });
          });
        }
        zoomAnchorRef.current = {
          prevCardW: cardWAt(prevIdx),
          clientX,
          clientY,
          targetX,
          targetY,
          cardEl,
          fracX,
          fracY,
          treeOffsets,
        };
      }
      return clamped;
    });
  };

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    const fp = fullpageRef.current;
    if (!anchor || !fp) return;
    zoomAnchorRef.current = null;
    const ratio = cardWAt(pagesZoomIdx) / anchor.prevCardW;
    if (!Number.isFinite(ratio) || ratio === 1) return;

    const card = anchor.cardEl && anchor.cardEl.isConnected ? anchor.cardEl : null;
    let cardTree: HTMLElement | null = null;
    if (card) {
      const r = card.getBoundingClientRect();
      const dy = r.top + anchor.fracY * r.height - anchor.targetY;
      fp.scrollTop = Math.max(0, fp.scrollTop + dy);
      cardTree = card.closest<HTMLElement>(".ws-tree-scroll");
      if (cardTree && cardTree.scrollWidth > cardTree.clientWidth) {
        const dx = r.left + anchor.fracX * r.width - anchor.targetX;
        cardTree.scrollLeft = Math.max(0, cardTree.scrollLeft + dx);
      }
    } else {
      const fpRect = fp.getBoundingClientRect();
      const anchorY = anchor.clientY !== null ? anchor.clientY - fpRect.top : fp.clientHeight / 2;
      fp.scrollTop = Math.max(0, (fp.scrollTop + anchorY) * ratio - anchorY);
    }

    for (const { el: tree, contentLeft, anchorX } of anchor.treeOffsets) {
      if (tree === cardTree || !tree.isConnected || tree.scrollWidth <= tree.clientWidth) continue;
      const board = tree.querySelector<HTMLElement>(".ws-tree-board");
      const padLeft = board ? board.offsetLeft : 0;
      const worldX = anchorX - contentLeft;
      const nextContentLeft = anchorX - worldX * ratio;
      tree.scrollLeft = Math.max(0, padLeft - nextContentLeft);
    }
  }, [pagesZoomIdx]);

  useEffect(() => {
    const el = fullpageRef.current;
    if (!el || view !== "pages") return;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      zoomAccumRef.current += event.deltaY;
      if (Math.abs(zoomAccumRef.current) < 12) return;
      const dir = zoomAccumRef.current > 0 ? -1 : 1;
      zoomAccumRef.current = 0;
      stepPagesZoom((idx) => idx + dir, event.clientX, event.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [view, pagesKept]);

  useLayoutEffect(() => {
    if (view === "pages" && fullpageRef.current) {
      fullpageRef.current.scrollTop = pagesScrollTopRef.current;
    }
  }, [view]);

  const pickDropdownItem = (key: string) => {
    skipBlurCommitRef.current = true;
    onSelect(key);
    setUrlMenuOpen(false);
    urlInputRef.current?.blur();
  };

  const active =
    placed.find((item) => item.key === selectedKey) ?? placed[0] ?? null;

  useEffect(() => {
    if (!active?.key) return;
    setRecentKeys((prev) => [active.key, ...prev.filter((k) => k !== active.key)]);
  }, [active?.key]);

  useEffect(() => {
    if (!urlMenuOpen) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (!urlFormRef.current?.contains(event.target as Node)) {
        setUrlMenuOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setUrlMenuOpen(false);
        urlInputRef.current?.blur();
      }
    };
    const onBlur = () => {
      if (document.activeElement?.tagName === "IFRAME") {
        setUrlMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [urlMenuOpen]);

  const recentSorted = useMemo(() => {
    const rank = new Map(recentKeys.map((key, idx) => [key, idx]));
    return [...placed].sort((a, b) => (rank.get(a.key) ?? 999) - (rank.get(b.key) ?? 999));
  }, [placed, recentKeys]);

  const recentHtmls = useMemo(
    () => recentSorted.filter((item) => item.kind === "design").slice(0, 10),
    [recentSorted],
  );
  const recentUrls = useMemo(
    () => recentSorted.filter((item) => item.kind === "url").slice(0, 10),
    [recentSorted],
  );

  const htmlCount = useMemo(
    () => placed.filter((item) => item.kind === "design").length,
    [placed],
  );
  const urlCount = placed.length - htmlCount;
  const hasBothKinds = recentHtmls.length > 0 && recentUrls.length > 0;

  const activeHtml =
    active?.kind === "design" && active.page !== undefined
      ? htmls[active.page]
      : undefined;

  const inlineSyncedRef = useRef<{ key: string; htmls: Set<string> }>({ key: "", htmls: new Set() });
  const iframeSourceRef = useRef<{ key: string; html: string | undefined }>({ key: "", html: undefined });
  if (inlineSyncedRef.current.key !== (active?.key ?? "")) {
    inlineSyncedRef.current = { key: active?.key ?? "", htmls: new Set() };
  }
  if (
    !active ||
    active.kind !== "design" ||
    iframeSourceRef.current.key !== active.key ||
    iframeSourceRef.current.html === undefined ||
    activeHtml === undefined ||
    (activeHtml !== iframeSourceRef.current.html && !inlineSyncedRef.current.htmls.has(activeHtml))
  ) {
    iframeSourceRef.current = { key: active?.key ?? "", html: activeHtml };
  }
  const iframeSourceHtml = iframeSourceRef.current.html;

  // A slide or an ad is shown at the size it says, as large as the stage lets it be.
  const fixedSize = active?.kind === "design" ? fixedSizes[active.key] : undefined;
  const [stageBox, setStageBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!stageEl) return;
    const measure = () => setStageBox({ width: stageEl.clientWidth, height: stageEl.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stageEl);
    return () => observer.disconnect();
  }, [stageEl]);
  const fixedScale =
    fixedSize && stageBox.width > 0
      ? Math.min(
          ...(fitStage ? [] : [1]),
          (stageBox.width - 32) / fixedSize.width,
          (stageBox.height - 32) / fixedSize.height,
        )
      : 1;

  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc?.documentElement) return;
    doc.documentElement.style.zoom = fixedSize ? String(fixedScale) : "";
  }, [fixedSize, fixedScale, frameLoads]);

  // A page that says which device it is for (`kanvas:device`) opens at that viewport; the user can still change it.
  /** The page with its local images put in (undefined for a moment when it has some). */
  const liveHtml = useInlinedHtml(iframeSourceHtml);
  const frameSrcDoc = useMemo(
    () => (liveHtml === undefined ? undefined : withStateRuntime(prepareFrameHtml(liveHtml))),
    [liveHtml],
  );
  const askedDevice = deviceFromHtml(activeHtml)?.id;
  useEffect(() => {
    // A page that does not say gets the desktop width, not the previous page's phone.
    if (active?.kind !== "design") return;
    setViewport(askedDevice === "mobile" ? "mobile" : askedDevice === "tablet" ? "tablet" : "desktop");
  }, [active?.key, active?.kind, askedDevice]);

  const rawUrl = active?.kind === "url" ? active.url?.url ?? "" : "";

  useEffect(() => {
    if (active?.kind === "design") {
      setUrlDraft(active.page ?? "index.html");
      setProxiedSrc("");
      return;
    }
    setUrlDraft(rawUrl);
    if (!rawUrl) {
      setProxiedSrc("");
      return;
    }
    try {
      const targetOrigin = new URL(rawUrl).origin;
      if (targetOrigin === window.location.origin) {
        setProxiedSrc("");
        return;
      }
    } catch {
      // ignore invalid URL
    }
    setNavHistory((prev) => {
      if (prev[navIndex] === rawUrl) return prev;
      const next = [...prev.slice(0, navIndex + 1), rawUrl];
      setNavIndex(next.length - 1);
      return next;
    });
    let alive = true;
    void proxyUrl(rawUrl).then((resolved) => {
      if (alive) setProxiedSrc(resolved);
    });
    return () => {
      alive = false;
    };
  }, [active?.kind, active?.page, rawUrl, reloadNonce]);

  const copyText = (label: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopied(label);
    window.setTimeout(() => setCopied(null), 1500);
  };

  const htmlUndoRef = useRef<Record<string, string[]>>({});
  const htmlRedoRef = useRef<Record<string, string[]>>({});
  const pendingScrollRef = useRef<{ key: string; x: number; y: number } | null>(null);

  const captureFrameScroll = () => {
    if (!active) return;
    const win = iframeRef.current?.contentWindow;
    const doc = iframeRef.current?.contentDocument;
    if (!win && !doc) return;
    pendingScrollRef.current = {
      key: active.key,
      x: win?.scrollX ?? doc?.documentElement?.scrollLeft ?? doc?.body?.scrollLeft ?? 0,
      y: win?.scrollY ?? doc?.documentElement?.scrollTop ?? doc?.body?.scrollTop ?? 0,
    };
  };

  const commitHtmlUpdate = async (nextHtml: string) => {
    if (!active || active.kind !== "design" || !active.page) return;
    if (inlineSyncedRef.current.key !== active.key) {
      inlineSyncedRef.current = { key: active.key, htmls: new Set() };
    }
    inlineSyncedRef.current.htmls.add(nextHtml);
    const prev = htmls[active.page];
    if (prev !== undefined && prev !== nextHtml) {
      const stack = htmlUndoRef.current[active.page] ?? [];
      stack.push(prev);
      if (stack.length > 50) stack.shift();
      htmlUndoRef.current[active.page] = stack;
      htmlRedoRef.current[active.page] = [];
    }
    await writeProjectHtml(projectDir, active.page, nextHtml);
    onReloadPreview();
  };

  const undoHtmlEdit = () => {
    if (!active || active.kind !== "design" || !active.page) return false;
    const stack = htmlUndoRef.current[active.page];
    if (!stack || stack.length === 0) return false;
    inlineSyncedRef.current.htmls.clear();
    captureFrameScroll();
    const prev = stack.pop()!;
    const current = htmls[active.page];
    if (current !== undefined) {
      const redo = htmlRedoRef.current[active.page] ?? [];
      redo.push(current);
      htmlRedoRef.current[active.page] = redo;
    }
    void writeProjectHtml(projectDir, active.page, prev).then(() => {
      onReloadPreview();
      setReloadNonce((n) => n + 1);
    });
    return true;
  };

  const redoHtmlEdit = () => {
    if (!active || active.kind !== "design" || !active.page) return false;
    const stack = htmlRedoRef.current[active.page];
    if (!stack || stack.length === 0) return false;
    inlineSyncedRef.current.htmls.clear();
    captureFrameScroll();
    const next = stack.pop()!;
    const current = htmls[active.page];
    if (current !== undefined) {
      const undo = htmlUndoRef.current[active.page] ?? [];
      undo.push(current);
      htmlUndoRef.current[active.page] = undo;
    }
    void writeProjectHtml(projectDir, active.page, next).then(() => {
      onReloadPreview();
      setReloadNonce((n) => n + 1);
    });
    return true;
  };

  const activeHtmlRef = useRef(activeHtml);
  activeHtmlRef.current = activeHtml;
  const annotateOpenRef = useRef(annotateOpen);
  annotateOpenRef.current = annotateOpen;
  const textEditModeRef = useRef(textEditMode);
  textEditModeRef.current = textEditMode;
  const commitHtmlRef = useRef(commitHtmlUpdate);
  commitHtmlRef.current = commitHtmlUpdate;
  const undoHtmlRef = useRef(undoHtmlEdit);
  undoHtmlRef.current = undoHtmlEdit;
  const redoHtmlRef = useRef(redoHtmlEdit);
  redoHtmlRef.current = redoHtmlEdit;
  const annotateRef = useRef(onAnnotateElement);
  annotateRef.current = onAnnotateElement;

  useEffect(() => {
    if (annotateOpen) setTextEditMode(false);
  }, [annotateOpen]);

  useEffect(() => {
    if (canvasMode !== "live" || view !== "preview" || active?.kind !== "design") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        if (undoHtmlRef.current()) {
          event.preventDefault();
          event.stopPropagation();
        }
      } else if ((key === "z" && event.shiftKey) || (key === "y" && !event.shiftKey)) {
        if (redoHtmlRef.current()) {
          event.preventDefault();
          event.stopPropagation();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canvasMode, view, active?.kind]);

  const commitUrl = () => {
    const trimmed = urlDraft.trim();
    if (!active) {
      if (/^(https?:\/\/|localhost[:/])/i.test(trimmed)) onAddUrl();
      return;
    }
    if (active.kind === "design") {
      if (!trimmed) {
        setUrlDraft(active.page ?? "index.html");
        return;
      }
      const matchPage = placed.find(
        (item) => item.kind === "design" && item.page?.toLowerCase() === trimmed.toLowerCase(),
      );
      if (matchPage) {
        onSelect(matchPage.key);
        return;
      }
      if (/^(https?:\/\/|localhost[:/])/i.test(trimmed)) {
        const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
        const urlFrame = placed.find((item) => item.kind === "url" && item.url);
        if (urlFrame?.url) {
          onUrl(urlFrame.url.id, normalized);
          onSelect(urlFrame.key);
        } else {
          onAddUrl();
        }
        return;
      }
      setUrlDraft(active.page ?? "index.html");
      return;
    }
    if (!active?.url) return;
    const normalized =
      trimmed && !/^https?:\/\//i.test(trimmed) ? `http://${trimmed}` : trimmed;
    setUrlDraft(normalized);
    if (normalized !== active.url.url) onUrl(active.url.id, normalized);
  };

  const goBack = () => {
    if (active?.kind === "design") {
      const idx = placed.findIndex((item) => item.key === active.key);
      if (idx > 0) onSelect(placed[idx - 1].key);
      return;
    }
    if (navIndex > 0 && active?.url) {
      const target = navHistory[navIndex - 1];
      setNavIndex(navIndex - 1);
      setUrlDraft(target);
      onUrl(active.url.id, target);
      return;
    }
    try {
      iframeRef.current?.contentWindow?.history.back();
    } catch {
      // Ignore cross-origin history errors.
    }
  };

  const goForward = () => {
    if (active?.kind === "design") {
      const idx = placed.findIndex((item) => item.key === active.key);
      if (idx >= 0 && idx < placed.length - 1) onSelect(placed[idx + 1].key);
      return;
    }
    if (navIndex >= 0 && navIndex < navHistory.length - 1 && active?.url) {
      const target = navHistory[navIndex + 1];
      setNavIndex(navIndex + 1);
      setUrlDraft(target);
      onUrl(active.url.id, target);
      return;
    }
    try {
      iframeRef.current?.contentWindow?.history.forward();
    } catch {
      // Ignore cross-origin history errors.
    }
  };

  const reloadCurrent = () => {
    if (active?.kind === "design") onReloadPreview();
    setReloadNonce((n) => n + 1);
  };

  const labelOf = (item: PlacedFrame | null) =>
    !item
      ? tr("No pages yet", "Belum ada halaman")
      : item.kind === "design"
        ? item.page ?? "index.html"
        : item.url?.url
          ? item.url.url.replace(/^https?:\/\//, "")
          : tr("New URL", "URL Baru");

  const renderInspectorContent = (tab: PanelTab) => {
    if (tab === "pages") {
      const htmlPages = placed.filter((item) => item.kind === "design");

      const byKey = new Map(htmlPages.map((item) => [item.key, item]));
      const groupedKeys = new Set<string>();
      const rawGroups: { id: string; name: string; items: PlacedFrame[] }[] = [];
      for (const section of sections ?? []) {
        const items = section.pages.flatMap((key) => {
          const item = byKey.get(key);
          if (!item) return [];
          groupedKeys.add(key);
          return [item];
        });
        if (items.length > 0) {
          rawGroups.push({
            id: section.id,
            name: section.name,
            items: applyOrderByKey(items, pagesOrder.pages[section.id], (item) => item.key),
          });
        }
      }
      const ungrouped = htmlPages.filter((item) => !groupedKeys.has(item.key));
      if (ungrouped.length > 0) {
        rawGroups.push({
          id: "other",
          name: rawGroups.length > 0 ? tr("Other", "Lainnya") : "",
          items: applyOrderByKey(ungrouped, pagesOrder.pages.other, (item) => item.key),
        });
      }
      const groups = applyOrderByKey(rawGroups, pagesOrder.sections, (group) => group.id);

      const moveSection = (groupId: string, dir: -1 | 1) => {
        const ids = groups.map((g) => g.id);
        const idx = ids.indexOf(groupId);
        const nextIdx = idx + dir;
        if (idx < 0 || nextIdx < 0 || nextIdx >= ids.length) return;
        const reordered = [...ids];
        [reordered[idx], reordered[nextIdx]] = [reordered[nextIdx], reordered[idx]];
        updatePagesOrder((prev) => ({ ...prev, sections: reordered }));
      };

      const reorderPage = (groupId: string, fromKey: string, toKey: string) => {
        if (fromKey === toKey) return;
        const group = groups.find((g) => g.id === groupId);
        if (!group) return;
        const keys = group.items.map((item) => item.key);
        const fromIdx = keys.indexOf(fromKey);
        const toIdx = keys.indexOf(toKey);
        if (fromIdx < 0 || toIdx < 0) return;
        const reordered = [...keys];
        const [moved] = reordered.splice(fromIdx, 1);
        reordered.splice(toIdx, 0, moved);
        updatePagesOrder((prev) => ({
          ...prev,
          pages: { ...prev.pages, [groupId]: reordered },
        }));
      };

      const openGroupStyle = (group: { id: string; items: PlacedFrame[] }) => {
        if (fullpageRef.current) pagesScrollTopRef.current = fullpageRef.current.scrollTop;
        const startKey = flowStarts?.[group.id];
        const target =
          (active && group.items.some((item) => item.key === active.key) ? active.key : undefined) ??
          (startKey && group.items.some((item) => item.key === startKey) ? startKey : undefined) ??
          group.items[0]?.key;
        if (target) onSelect(target);
        setView("styles");
      };

      const renderGroupActions = (group: { id: string; name?: string; items: PlacedFrame[] }) => {
        const groupKeys = new Set(group.items.map((item) => item.key));
        const edgeCount = flowEdges.filter((edge) => groupKeys.has(edge.from) && groupKeys.has(edge.to) && edge.from !== edge.to).length;
        const issueCount = flowIssues[group.id] ?? 0;
        const menuOpen = quickMenu?.id === group.id;
        return (
          <>
            {(layoutIssues[group.id] ?? 0) > 0 && (
              <button
                type="button"
                className="ws-group-status warn"
                onClick={() => onFixLayout?.(group.id)}
                title={tr("Some pages do not fit their size. Ask the agent to fix them", "Ada page yang isinya tidak muat di ukurannya. Minta agen perbaiki")}
              >
                <Icon name="alert" size={11} />
                <span>{tr(`${layoutIssues[group.id]} ${layoutIssues[group.id] === 1 ? "page overflows" : "pages overflow"}`, `${layoutIssues[group.id]} page meluber`)}</span>
              </button>
            )}
            {issueCount > 0 ? (
              <button
                type="button"
                className="ws-group-status warn"
                onClick={() => onFixFlow?.(group.id)}
                title={tr("Ask the agent to fix flow issues", "Minta agen perbaiki masalah alur")}
              >
                <Icon name="alert" size={11} />
                <span>{tr(`${issueCount} flow ${issueCount === 1 ? "issue" : "issues"}`, `${issueCount} masalah alur`)}</span>
              </button>
            ) : edgeCount > 0 ? (
              <span className="ws-group-status active">
                <span className="ws-group-status-dot" aria-hidden="true" />
                <span>{tr(`Prototype active · ${edgeCount} links`, `Prototipe aktif · ${edgeCount} alur`)}</span>
              </span>
            ) : group.items.length > 1 ? (
              <span className="ws-group-status muted">
                <span>{tr("No prototype links", "Belum ada alur")}</span>
              </span>
            ) : null}
            <button
              type="button"
              className="ws-group-style-btn"
              onClick={() => openGroupStyle(group)}
            >
              <Icon name="sliders" size={11} />
              <span>Style</span>
            </button>
            {(onQuickAction || onRebuildFlow) && (
              <button
                type="button"
                className={menuOpen ? "ws-group-style-btn active" : "ws-group-style-btn"}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  quickBtnRef.current = event.currentTarget;
                  setQuickMenu((open) => (open?.id === group.id ? null : { id: group.id, x: rect.left, y: rect.bottom + 6 }));
                }}
              >
                <Icon name="zap" size={11} />
                <span>Quick actions</span>
                <Icon name={menuOpen ? "chevronUp" : "chevronDown"} size={11} />
              </button>
            )}
            {groups.length > 1 && (() => {
              const gIdx = groups.findIndex((g) => g.id === group.id);
              return (
                <span className="ws-group-reorder" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="ws-group-move-btn"
                    disabled={gIdx <= 0}
                    title={tr("Move section up", "Geser section ke atas")}
                    aria-label={tr("Move section up", "Geser section ke atas")}
                    onClick={() => moveSection(group.id, -1)}
                  >
                    <Icon name="chevronUp" size={11} />
                  </button>
                  <button
                    type="button"
                    className="ws-group-move-btn"
                    disabled={gIdx >= groups.length - 1}
                    title={tr("Move section down", "Geser section ke bawah")}
                    aria-label={tr("Move section down", "Geser section ke bawah")}
                    onClick={() => moveSection(group.id, 1)}
                  >
                    <Icon name="chevronDown" size={11} />
                  </button>
                </span>
              );
            })()}
            {onDeleteSection && group.id !== "other" && (
              <button
                type="button"
                className="ws-group-delete-btn"
                title={tr("Delete all designs in section", "Hapus semua desain di section ini")}
                aria-label={tr("Delete all designs in section", "Hapus semua desain di section ini")}
                onClick={(event) => {
                  event.stopPropagation();
                  const files = group.items.flatMap((item) => (item.page ? [item.page] : []));
                  if (files.length === 0) return;
                  onDeleteSection(group.id, files);
                }}
              >
                <Icon name="trash" size={11} />
              </button>
            )}
          </>
        );
      };

      const zoom = { ...PAGES_ZOOM_STEPS[pagesZoomIdx], cardW: cardWAt(pagesZoomIdx) };
      const liveHtml = true;
      const panelStyle = {
        "--ws-card-w": `${zoom.cardW}px`,
        "--ws-grid-gap": `${zoom.gridGap}px`,
        "--ws-tree-gap": `${zoom.treeGap}px`,
        "--ws-tree-row-gap": `${zoom.treeRowGap}px`,
      } as React.CSSProperties;

      const renderCardInner = (item: PlacedFrame, interactive: boolean) => {
        const thumb = thumbs?.[item.key];
        const fixed = fixedSizes[item.key];
        const html = item.page ? htmls[item.page] : undefined;
        const dev = deviceFromHtml(html);
        const w = Math.round(fixed?.width ?? thumb?.width ?? dev?.width ?? item.width);
        const h = Math.round(fixed?.height ?? thumb?.height ?? item.height);
        const title = labelOf(item);
        const noteText = pageNotes?.[item.key]?.text?.trim() ?? "";
        return (
          <>
            {onSaveNote && (
              <button
                type="button"
                className={noteText ? "ws-page-note-btn has-note" : "ws-page-note-btn"}
                title={noteText ? noteText : tr("Add page note for agent", "Tambah catatan halaman untuk agent")}
                aria-label={tr("Page note", "Catatan halaman")}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  openNoteEditor(item.key, event.currentTarget);
                }}
              >
                <Icon name="edit" size={11} />
              </button>
            )}
            <PageCardThumb
              html={html}
              thumb={thumb}
              width={w}
              height={h}
              cardW={zoom.cardW}
              liveHtml={liveHtml}
              interactive={interactive}
            />
            <span className="ws-page-card-foot">
              <span className="ws-page-card-name">{title.replace(/\.html?$/i, "")}</span>
              <PageCardSize width={w} height={h} issues={layoutOf.get(item.key)} />
            </span>
          </>
        );
      };

      const orderedKeys = groups.flatMap((g) => g.items.map((i) => i.key));

      const renderHtmlCard = (item: PlacedFrame, groupId: string) => {
        const multiCount = selectedKeys.length;
        const isLive = multiCount <= 1 && item.key === liveCardKey;
        const isSelected =
          multiCount > 1
            ? selectedKeys.includes(item.key)
            : isLive || (liveCardKey === null && selectedKey !== null && item.key === selectedKey);
        return (
          <SortableGridPageCard
            key={item.key}
            id={item.key}
            groupId={groupId}
            ariaSelected={isSelected}
            className={isLive ? "ws-page-card active live" : isSelected ? "ws-page-card active" : "ws-page-card"}
            onClick={(event) => {
              event.stopPropagation();
              if (event.shiftKey) {
                const anchor = anchorKeyRef.current ?? liveCardKey ?? selectedKey ?? item.key;
                const aIdx = orderedKeys.indexOf(anchor);
                const bIdx = orderedKeys.indexOf(item.key);
                const range =
                  aIdx >= 0 && bIdx >= 0
                    ? orderedKeys.slice(Math.min(aIdx, bIdx), Math.max(aIdx, bIdx) + 1)
                    : [item.key];
                setLiveCardKey(null);
                onSelectKeys?.(range);
                onSelect(item.key);
                return;
              }
              if (event.metaKey || event.ctrlKey) {
                const base = selectedKeys.length > 0 ? selectedKeys : selectedKey ? [selectedKey] : [];
                const next = base.includes(item.key)
                  ? base.filter((k) => k !== item.key)
                  : [...base, item.key];
                anchorKeyRef.current = item.key;
                setLiveCardKey(null);
                onSelectKeys?.(next);
                if (next.length > 0) onSelect(next[next.length - 1]);
                else onClearSelection?.();
                return;
              }
              anchorKeyRef.current = item.key;
              setLiveCardKey(item.key);
              onSelectKeys?.([item.key]);
              onSelect(item.key);
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              onSelect(item.key);
              setView("preview");
            }}
          >
            {renderCardInner(item, isLive)}
          </SortableGridPageCard>
        );
      };

      const activeDragItem = activeGridDrag
        ? groups.find((g) => g.id === activeGridDrag.groupId)?.items.find((i) => i.key === activeGridDrag.key) ?? null
        : null;

      return (
        <div
          className={activeGridDrag ? "ws-panel ws-pages-panel reordering" : "ws-panel ws-pages-panel"}
          style={panelStyle}
          onClick={() => {
            setLiveCardKey(null);
            onSelectKeys?.([]);
            onClearSelection?.();
          }}
        >
          {htmlPages.length === 0 ? (
            <CanvasStarter onPick={(size) => (onCreatePage ? onCreatePage(size) : onAddBlank())} />
          ) : pagesView === "tree" ? (
            <PagesFlowTree
              groups={groups}
              edges={flowEdges}
              flowPages={flowPages}
              flowStarts={flowStarts}
              activeKey={selectedKey}
              liveCardKey={liveCardKey}
              selectedSectionId={selectedSectionId}
              thumbs={thumbs}
              fixedSizes={fixedSizes}
              htmls={htmls}
              cardW={zoom.cardW}
              liveHtml={liveHtml}
              onStyle={openGroupStyle}
              onReorderPage={reorderPage}
              pageNotes={pageNotes}
              onOpenNote={onSaveNote ? openNoteEditor : undefined}
              renderGroupActions={renderGroupActions}
              onSelect={(key) => {
                setLiveCardKey(key);
                onSelect(key);
              }}
              onSelectSection={(sectionId) => {
                setLiveCardKey(null);
                onSelectSection?.(sectionId);
              }}
              onOpen={(key) => {
                onSelect(key);
                setView("preview");
              }}
            />
          ) : (
            <DndContext
              sensors={dndSensors}
              collisionDetection={closestCenter}
              onDragStart={(event: DragStartEvent) => {
                const groupId = String(event.active.data.current?.groupId ?? "");
                if (!groupId) return;
                setActiveGridDrag({ key: String(event.active.id), groupId });
              }}
              onDragEnd={(event: DragEndEvent) => {
                const { active: dragActive, over } = event;
                setActiveGridDrag(null);
                if (!over || dragActive.id === over.id) return;
                const fromGroup = String(dragActive.data.current?.groupId ?? "");
                const toGroup = String(over.data.current?.groupId ?? "");
                if (!fromGroup || fromGroup !== toGroup) return;
                reorderPage(fromGroup, String(dragActive.id), String(over.id));
              }}
              onDragCancel={() => setActiveGridDrag(null)}
            >
              <div className="ws-pages-groups" role="listbox" aria-label={tr("HTML pages", "Daftar halaman HTML")}>
                {groups.map((group) => (
                  <section
                    key={group.id}
                    className={group.id === selectedSectionId ? "ws-pages-group selected" : "ws-pages-group"}
                    onClick={(event) => {
                      event.stopPropagation();
                      setLiveCardKey(null);
                      onSelectKeys?.([]);
                      if (group.id !== "other") onSelectSection?.(group.id);
                      else onClearSelection?.();
                    }}
                  >
                    {group.name && (
                      <div className="ws-pages-group-head">
                        <span className="ws-pages-group-title">{group.name}</span>
                        <span className="ws-pages-group-count">{group.items.length}</span>
                        {renderGroupActions(group)}
                      </div>
                    )}
                    <SortableContext items={group.items.map((item) => item.key)} strategy={rectSortingStrategy}>
                      <div className="ws-pages-grid">
                        {group.items.map((item) => renderHtmlCard(item, group.id))}
                        <button
                          type="button"
                          className="ws-page-add-card"
                          onClick={(event) => {
                            event.stopPropagation();
                            onAddBlank(group.id);
                          }}
                          title={tr("Add HTML page", "Tambah halaman HTML")}
                        >
                          <span>Add</span>
                          <Icon name="plus" size={16} />
                        </button>
                      </div>
                    </SortableContext>
                  </section>
                ))}
              </div>
              <DragOverlay dropAnimation={{ duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }}>
                {activeDragItem ? (
                  <div className="ws-page-card drag-ghost" style={panelStyle}>
                    {renderCardInner(activeDragItem, false)}
                  </div>
                ) : null}
              </DragOverlay>
            </DndContext>
          )}
          {noteEditor &&
            createPortal(
              <div
                ref={notePopRef}
                className="ws-note-popover"
                style={{ left: noteEditor.x, top: noteEditor.y }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="ws-note-popover-head">
                  <span className="ws-note-popover-title">
                    <Icon name="edit" size={12} />
                    <span>{noteEditor.key.replace(/\.html?$/i, "")}</span>
                  </span>
                  <span className="ws-note-popover-hint">{tr("Always read by agent", "Selalu dibaca agent")}</span>
                </div>
                <textarea
                  className="ws-note-popover-input"
                  rows={4}
                  autoFocus
                  value={noteDraft}
                  placeholder={tr("Write rules or notes for this page...", "Tulis catatan atau aturan khusus untuk halaman ini...")}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      onSaveNote?.(noteEditor.key, noteDraft);
                      setNoteEditor(null);
                    } else if (e.key === "Escape") {
                      setNoteEditor(null);
                    }
                  }}
                />
                <div className="ws-note-popover-foot">
                  {pageNotes?.[noteEditor.key]?.text ? (
                    <button
                      type="button"
                      className="ws-note-clear-btn"
                      onClick={() => {
                        onSaveNote?.(noteEditor.key, "");
                        setNoteEditor(null);
                      }}
                    >
                      {tr("Clear", "Hapus")}
                    </button>
                  ) : (
                    <span />
                  )}
                  <div className="ws-note-popover-actions">
                    <button type="button" className="ws-note-cancel-btn" onClick={() => setNoteEditor(null)}>
                      {tr("Cancel", "Batal")}
                    </button>
                    <button
                      type="button"
                      className="ws-note-save-btn"
                      onClick={() => {
                        onSaveNote?.(noteEditor.key, noteDraft);
                        setNoteEditor(null);
                      }}
                    >
                      {tr("Save", "Simpan")}
                    </button>
                  </div>
                </div>
              </div>,
              document.body,
            )}
          {quickMenu &&
            createPortal(
              <div ref={quickMenuRef} className="sec-menu" role="menu" style={{ left: quickMenu.x, top: quickMenu.y }}>
                {onRebuildFlow && (
                  <button
                    type="button"
                    role="menuitem"
                    className="sec-menu-item"
                    onClick={() => {
                      const id = quickMenu.id;
                      setQuickMenu(null);
                      onRebuildFlow(id);
                    }}
                  >
                    <span className="sec-menu-label">
                      <Icon name="sparkle" size={13} />
                      <span>Rebuild prototype</span>
                    </span>
                    <span className="sec-menu-hint">Rebuild the prototype with the agent</span>
                  </button>
                )}
                {onQuickAction &&
                  QUICK_ACTIONS.map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      role="menuitem"
                      className="sec-menu-item"
                      onClick={() => {
                        const id = quickMenu.id;
                        setQuickMenu(null);
                        onQuickAction(id, action.id);
                      }}
                    >
                      <span className="sec-menu-label">
                        <Icon name="sparkle" size={13} />
                        <span>{action.label}</span>
                      </span>
                      <span className="sec-menu-hint">{action.hint}</span>
                    </button>
                  ))}
              </div>,
              document.body,
            )}

        </div>
      );
    }

    if (tab === "styles") {
      return (
        <StylesPanel
          html={activeHtml}
          canEdit={active?.kind === "design" && activeHtml !== undefined}
          onChangeHtml={(next) => void commitHtmlUpdate(next)}
          projectDir={projectDir}
          onBack={() => setView("pages")}
        />
      );
    }

    return (
      <div className="ws-panel ws-code-panel">
        <div className="ws-sec-head">
          <span>PURE HTML</span>
          {activeHtml && (
            <button
              type="button"
              className="ws-mini-btn"
              onClick={() => copyText("html", activeHtml)}
            >
              {copied === "html" ? tr("Copied!", "Disalin!") : tr("Copy HTML", "Copy HTML")}
            </button>
          )}
        </div>
        <pre className="ws-code-pre">
          {activeHtml ?? tr("// Select an HTML page to view code.", "// Pilih halaman HTML untuk melihat kode.")}
        </pre>
      </div>
    );
  };

  return (
    <div className="webstudio">
      <div className="ws-main">
        {toolbarTarget &&
          createPortal(
        <header className={annotateOpen ? "ws-topbar annotating" : "ws-topbar"} data-tauri-drag-region>
          <div className="ws-left-actions" data-tauri-drag-region>
            {!isDraft && view === "hub" ? (
              <div className="ws-hub-crumb" data-tauri-drag-region>
                <Icon name="folder" size={14} />
                <span>Folders</span>
              </div>
            ) : (
              <>
                {(!isDraft || onOpenFolderBrowser) && (
                  <Button
                    size="lg"
                    variant="secondary"
                    className="ws-folders-back"
                    data-tooltip={isDraft ? "Back to Drafts & Folders" : "Back to Folders"}
                    data-tooltip-align="left"
                    onClick={() => {
                      if (isDraft) {
                        onOpenFolderBrowser?.();
                      } else {
                        onCanvasModeChange?.("live");
                        setView("hub");
                      }
                    }}
                  >
                    <Icon name="chevronLeft" size={BUTTON_ICON.lg} />
                    <Icon name="folder" size={BUTTON_ICON.lg} />
                    <span>{folderLabel || (isDraft ? "Drafts" : "Folders")}</span>
                  </Button>
                )}
                <div
                  className="ws-view-tabs"
                  data-design={canvasMode === "frame" ? "1" : undefined}
                  role="tablist"
                  aria-label={tr("Studio view", "Tampilan studio")}
                  data-tauri-drag-region
                >
                  <Button
                    size="lg"
                    role="tab"
                    aria-selected={canvasMode !== "frame" && view === "pages"}
                    className={canvasMode !== "frame" && view === "pages" ? "ws-view-btn active" : "ws-view-btn"}
                    aria-label="Canvas"
                    onClick={() => {
                      onCanvasModeChange?.("live");
                      setView("pages");
                    }}
                  >
                    <Icon name="frame" size={BUTTON_ICON.lg} />
                    <span>Canvas</span>
                  </Button>
                  <Button
                    size="lg"
                    role="tab"
                    aria-selected={canvasMode !== "frame" && view === "preview"}
                    className={canvasMode !== "frame" && view === "preview" ? "ws-view-btn active" : "ws-view-btn"}
                    data-tooltip={tr("Interactive Prototype & Live Preview", "Prototype Interaktif & Live Preview")}
                    onClick={() => {
                      onCanvasModeChange?.("live");
                      setView("preview");
                      if (selectedKey === null && active) onSelect(active.key);
                    }}
                  >
                    <Icon name="play" size={BUTTON_ICON.lg} />
                    <span>Prototype</span>
                  </Button>
                  {STUDIO_TABS.filter((t) => t.id !== "pages").map(({ id, label, icon }) => (
                    <IconButton
                      key={id}
                      size="lg"
                      icon={icon}
                      role="tab"
                      aria-selected={canvasMode !== "frame" && view === id}
                      className={[
                        "ws-view-btn",
                        "ws-view-icon",
                        canvasMode !== "frame" && view === id ? "active" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => {
                        const alreadyLive = canvasMode !== "frame";
                        onCanvasModeChange?.("live");
                        setView((prev) => (alreadyLive && prev === id ? "preview" : id));
                      }}
                      data-tooltip={label}
                      aria-label={label}
                    />
                  ))}
                </div>
              </>
            )}
          </div>

          {canvasMode !== "frame" && (
          <div className="ws-center-actions" data-tauri-drag-region>
            {view === "preview" ? (
              <form
                ref={urlFormRef}
                className="ws-top-url"
                data-tauri-drag-region
                onSubmit={(e) => {
                  e.preventDefault();
                  commitUrl();
                  setUrlMenuOpen(false);
                  urlInputRef.current?.blur();
                }}
              >
                <button
                  type="button"
                  className="ws-nav-btn"
                  onClick={goBack}
                  data-tooltip={tr("Back", "Kembali")}
                  aria-label={tr("Back", "Kembali")}
                >
                  ←
                </button>
                <button
                  type="button"
                  className="ws-nav-btn"
                  onClick={goForward}
                  data-tooltip={tr("Forward", "Maju")}
                  aria-label={tr("Forward", "Maju")}
                >
                  →
                </button>
                <button
                  type="button"
                  className="ws-nav-btn"
                  onClick={reloadCurrent}
                  data-tooltip={tr("Reload", "Muat ulang")}
                  aria-label={tr("Reload", "Muat ulang")}
                >
                  <Icon name="refresh" size={13} />
                </button>
                <input
                  ref={urlInputRef}
                  type="text"
                  className="ws-top-url-input"
                  value={urlDraft}
                  placeholder={active?.kind === "design" ? "index.html" : "http://localhost:7020"}
                  aria-label={tr("Preview URL or page", "URL atau halaman pratinjau")}
                  aria-expanded={urlMenuOpen}
                  onFocus={() => setUrlMenuOpen(true)}
                  onClick={() => setUrlMenuOpen(true)}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  onBlur={() => {
                    if (skipBlurCommitRef.current) {
                      skipBlurCommitRef.current = false;
                    } else {
                      commitUrl();
                    }
                    setUrlMenuOpen(false);
                  }}
                />
                {urlMenuOpen && placed.length > 0 && (
                  <div
                    className={
                      hasBothKinds
                        ? "ws-dropdown-menu ws-url-dropdown ws-url-dropdown-wide"
                        : "ws-dropdown-menu ws-url-dropdown"
                    }
                    role="listbox"
                    aria-label={tr("Recent pages and servers", "Halaman dan server terbaru")}
                  >
                    <div className="ws-url-dropdown-head">
                      <span>{tr("Recent", "Terbaru")}</span>
                      <span>{`${htmlCount} HTML · ${urlCount} URL`}</span>
                    </div>
                    {projectDir && (
                      <div
                        className="ws-dir-info ws-url-dir-info"
                        title={projectDir}
                        onMouseDown={(e) => e.preventDefault()}
                      >
                        <Icon name="folder" size={12} />
                        <span className="ws-dir-path">
                          {canvasPathParts(projectDir, canvasRootDir).map((part, idx, arr) => (
                            <Fragment key={`${idx}-${part}`}>
                              {idx > 0 && <span className="ws-dir-sep" aria-hidden="true">/</span>}
                              <span className={idx === arr.length - 1 ? "ws-dir-part is-current" : "ws-dir-part"}>
                                {part}
                              </span>
                            </Fragment>
                          ))}
                        </span>
                      </div>
                    )}
                    {hasBothKinds ? (
                      <div className="ws-url-dropdown-cols">
                        <div className="ws-url-dropdown-col">
                          <div className="ws-url-col-title">{`HTML (${htmlCount})`}</div>
                          {projectDir && (
                            <div
                              className="ws-html-real-path"
                              title={projectDir}
                              onMouseDown={(e) => e.preventDefault()}
                            >
                              {realPathLabel(projectDir)}
                            </div>
                          )}
                          <div className="ws-url-dropdown-list">
                            {recentHtmls.map((item) => {
                              const isSelected = item.key === active?.key;
                              return (
                                <button
                                  key={item.key}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  className={isSelected ? "ws-dropdown-item active" : "ws-dropdown-item"}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => pickDropdownItem(item.key)}
                                >
                                  <Icon name="code" size={13} />
                                  <span className="ws-dropdown-item-label">{labelOf(item)}</span>
                                  {isSelected && <Icon name="check" size={13} />}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <div className="ws-url-dropdown-col">
                          <div className="ws-url-col-title">{`LIVE URL (${urlCount})`}</div>
                          <div className="ws-url-dropdown-list">
                            {recentUrls.map((item) => {
                              const isSelected = item.key === active?.key;
                              return (
                                <button
                                  key={item.key}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  className={isSelected ? "ws-dropdown-item active" : "ws-dropdown-item"}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => pickDropdownItem(item.key)}
                                >
                                  <Icon name="monitor" size={13} />
                                  <span className="ws-dropdown-item-label">{labelOf(item)}</span>
                                  {isSelected && <Icon name="check" size={13} />}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="ws-url-dropdown-list">
                        {recentHtmls.length > 0 && projectDir && (
                          <div
                            className="ws-html-real-path"
                            title={projectDir}
                            onMouseDown={(e) => e.preventDefault()}
                          >
                            {realPathLabel(projectDir)}
                          </div>
                        )}
                        {(recentHtmls.length > 0 ? recentHtmls : recentUrls).map((item) => {
                          const isSelected = item.key === active?.key;
                          return (
                            <button
                              key={item.key}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className={isSelected ? "ws-dropdown-item active" : "ws-dropdown-item"}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => pickDropdownItem(item.key)}
                            >
                              <Icon name={item.kind === "url" ? "monitor" : "code"} size={13} />
                              <span className="ws-dropdown-item-label">{labelOf(item)}</span>
                              {isSelected && <Icon name="check" size={13} />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {(htmlCount > 10 || urlCount > 10) && (
                      <button
                        type="button"
                        className="ws-dropdown-item ws-url-dropdown-all"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          skipBlurCommitRef.current = true;
                          setView("pages");
                          setUrlMenuOpen(false);
                          urlInputRef.current?.blur();
                        }}
                      >
                        <Icon name="menu" size={13} />
                        <span>{tr(`View all (${placed.length})`, `Lihat semua (${placed.length})`)}</span>
                      </button>
                    )}
                  </div>
                )}
              </form>
            ) : (
              (() => {
                const tab = STUDIO_TABS.find((t) => t.id === view);
                if (!tab) return null;
                return (
                  <div className="ws-center-title" data-tauri-drag-region>
                    <Icon name={tab.icon} size={14} />
                    <span>{tab.label}</span>
                    {view === "pages" && (
                      <Button
                        size="sm"
                        variant="subtle"
                        pill
                        className="ws-dir-pill"
                        title={tr("Open Project Hub", "Buka Project Hub")}
                        onClick={() => setView("hub")}
                      >
                        <Icon name="folder" size={BUTTON_ICON.sm} />
                        <span className="ws-dir-path">
                          {canvasPathParts(projectDir, canvasRootDir).map((part, idx, arr) => (
                            <Fragment key={`${idx}-${part}`}>
                              {idx > 0 && <span className="ws-dir-sep" aria-hidden="true">/</span>}
                              <span className={idx === arr.length - 1 ? "ws-dir-part is-current" : "ws-dir-part"}>
                                {part}
                              </span>
                            </Fragment>
                          ))}
                        </span>
                      </Button>
                    )}
                    {view !== "pages" && active && (
                      <span className="ws-center-sub">{`· ${labelOf(active)}`}</span>
                    )}
                  </div>
                );
              })()
            )}
          </div>
          )}

          <div className="ws-right-actions" data-tauri-drag-region>
            {canvasMode !== "frame" && view === "pages" && (
              <Segmented>
                <div className="ws-canvas-seg" role="group" aria-label={tr("Canvas zoom", "Zoom canvas")}>
                  <Button
                    variant="tab"
                    data-icon-only=""
                    disabled={pagesZoomIdx === 0}
                    onClick={() => stepPagesZoom((i) => i - 1)}
                    aria-label={tr("Zoom out", "Zoom out")}
                  >
                    −
                  </Button>
                  <Button
                    variant="tab"
                    className="ws-canvas-seg-val"
                    onClick={() => stepPagesZoom(PAGES_ZOOM_DEFAULT)}
                    title={tr("Reset to 100%", "Reset to 100%")}
                  >
                    {PAGES_ZOOM_STEPS[pagesZoomIdx].label}
                  </Button>
                  <Button
                    variant="tab"
                    data-icon-only=""
                    disabled={pagesZoomIdx === PAGES_ZOOM_STEPS.length - 1}
                    onClick={() => stepPagesZoom((i) => i + 1)}
                    aria-label={tr("Zoom in", "Zoom in")}
                  >
                    +
                  </Button>
                </div>
                <span className="ui-seg-sep" aria-hidden="true" />
                <div className="ws-canvas-seg" role="tablist" aria-label={tr("Canvas view", "Canvas view")}>
                  <Button
                    variant="tab"
                    icon="layout"
                    role="tab"
                    aria-selected={pagesView === "grid"}
                    onClick={() => setPagesView("grid")}
                  >
                    Grid
                  </Button>
                  <Button
                    variant="tab"
                    icon="play"
                    role="tab"
                    aria-selected={pagesView === "tree"}
                    onClick={() => setPagesView("tree")}
                  >
                    Tree
                  </Button>
                </div>
              </Segmented>
            )}
            {canvasMode !== "frame" && view === "preview" && Boolean(fixedSize) && (
              <button
                type="button"
                className={fitStage ? "ws-vp-btn ws-vp-icon active" : "ws-vp-btn ws-vp-icon"}
                aria-label={tr("Fit to screen", "Penuhi lebar layar")}
                data-tooltip={
                  fitStage
                    ? tr("Fit to screen (click for 1:1)", "Penuhi layar (klik untuk 1:1)")
                    : tr("1:1 actual size (click to fit)", "Ukuran asli 1:1 (klik untuk penuh)")
                }
                onClick={() => setFitStage((v) => !v)}
              >
                <Icon name="maximize" size={14} />
              </button>
            )}
            {canvasMode !== "frame" && view === "preview" && (() => {
              const activeVp =
                VIEWPORT_OPTIONS.find((opt) => opt.mode === viewport) ?? VIEWPORT_OPTIONS[0];
              return (
                <button
                  type="button"
                  className="ws-vp-btn ws-vp-icon"
                  aria-label={tr("Switch viewport", "Ganti ukuran layar")}
                  data-tooltip={`${activeVp.label} · ${tr("click to switch", "klik untuk ganti")}`}
                  onClick={() => {
                    const i = VIEWPORT_OPTIONS.findIndex((o) => o.mode === viewport);
                    setViewport(VIEWPORT_OPTIONS[(i + 1) % VIEWPORT_OPTIONS.length].mode);
                  }}
                >
                  <Icon name={activeVp.icon} size={15} />
                </button>
              );
            })()}
            {canvasMode === "live" && view === "preview" && active?.kind === "design" && (
              <button
                type="button"
                className={
                  textEditMode ? "ws-vp-btn ws-annotate-btn active" : "ws-vp-btn ws-annotate-btn"
                }
                onClick={() => setTextEditMode((v) => !v)}
                data-tooltip={
                  textEditMode
                    ? tr("Back to interactive prototype", "Kembali ke mode interaktif")
                    : tr("Edit text & reorder layout (pauses clicks)", "Edit teks & geser layout (jeda klik)")
                }
                data-tooltip-align="right"
                aria-pressed={textEditMode}
              >
                <Icon name="edit" size={14} />
                <span className="ws-annotate-label">
                  {textEditMode ? tr("Editing", "Editing") : tr("Edit", "Edit")}
                </span>
              </button>
            )}
            {(canvasMode === "frame" || view === "preview") && (
              <button
                type="button"
                className={
                  annotateOpen ? "ws-vp-btn ws-annotate-btn active" : "ws-vp-btn ws-annotate-btn"
                }
                onClick={onToggleAnnotate}
                data-tooltip={
                  annotateOpen
                    ? tr("Cancel annotation (Esc)", "Batalkan anotasi (Esc)")
                    : canvasMode === "frame"
                      ? tr("Annotate region / drawing on canvas", "Anotasi area / coret di kanvas")
                      : tr("Annotate element", "Annotate elemen")
                }
                data-tooltip-align={annotateOpen ? undefined : "right"}
                aria-label={
                  annotateOpen
                    ? tr("Cancel annotation", "Batalkan anotasi")
                    : tr("Annotate", "Annotate")
                }
              >
                <Icon name="annotate" size={14} />
                <span className="ws-annotate-label">{annotateOpen ? "Selecting" : "Annotate"}</span>
              </button>
            )}
          </div>
        </header>,
            toolbarTarget,
          )}

        {view === "preview" && (
          <div className="ws-stage" ref={setStageEl}>
            <div
              className={urlMenuOpen ? "ws-stage-blur open" : "ws-stage-blur"}
              aria-hidden="true"
              onMouseDown={() => {
                setUrlMenuOpen(false);
                urlInputRef.current?.blur();
              }}
            />
            <div
              className={fixedSize ? "ws-frame-wrap fixed" : viewport === "mobile" ? "ws-frame-wrap phone" : viewport === "tablet" ? "ws-frame-wrap tablet" : "ws-frame-wrap"}
              style={fixedSize ? { width: fixedSize.width * fixedScale, height: fixedSize.height * fixedScale, maxWidth: "none" } : { maxWidth: VIEWPORT_WIDTHS[viewport] }}
            >
              {!active ? (
                <div className="empty">
                  <div className="empty-mark">
                    <Icon name="monitor" size={24} />
                  </div>
                  <h3>{tr("No pages yet", "Belum ada halaman")}</h3>
                  <p>
                    {tr(
                      "Describe a website in chat or add an HTML page / Live URL.",
                      "Jelaskan website di chat atau tambah halaman HTML / Live URL.",
                    )}
                  </p>
                </div>
              ) : active.kind === "design" ? (
                activeHtml === undefined || frameSrcDoc === undefined ? (
                  <div className="empty">
                    <p>{tr("Loading page...", "Memuat halaman...")}</p>
                  </div>
                ) : (
                  <iframe
                    ref={iframeRef}
                    key={`${active.key}:${reloadNonce}`}
                    title={active.page ?? "Preview"}
                    srcDoc={frameSrcDoc}
                    sandbox="allow-scripts allow-same-origin"
                    className="ws-iframe"
                    style={fixedSize ? { width: fixedSize.width * fixedScale, height: fixedSize.height * fixedScale, flex: "none" } : undefined}
                    onLoad={() => {
                      const frame = iframeRef.current;
                      if (!frame) return;
                      setFrameLoads((n) => n + 1);
                      try {
                        const win = frame.contentWindow;
                        const doc = frame.contentDocument;
                        if (win && !win.location.href.startsWith("about:srcdoc")) {
                          setReloadNonce((n) => n + 1);
                          return;
                        }
                        if (!doc) return;
                        if (fixedSize && doc.documentElement) {
                          doc.documentElement.style.zoom = String(fixedScale);
                        }
                        // A link that came with a state (page.html#empty) opens the page already in it.
                        if (pendingState.current !== undefined) {
                          win?.postMessage({ kanvasState: pendingState.current }, "*");
                          pendingState.current = undefined;
                        }
                        if (pendingScrollRef.current && pendingScrollRef.current.key === active.key) {
                          const { x, y } = pendingScrollRef.current;
                          pendingScrollRef.current = null;
                          win?.scrollTo(x, y);
                          requestAnimationFrame(() => win?.scrollTo(x, y));
                        }
                        doc.addEventListener("click", (event) => {
                          const target = (event.target as HTMLElement | null)?.closest("a");
                          if (!target) return;
                          const href = target.getAttribute("href")?.trim();
                          if (!href || href.startsWith("#")) return;
                          event.preventDefault();
                          const clean = href.replace(/^\.\//, "").split(/[?#]/)[0];
                          const pageMatch = placed.find(
                            (item) =>
                              item.kind === "design" &&
                              item.page?.toLowerCase() === clean.toLowerCase(),
                          );
                          if (!pageMatch) return;
                          const state = stateOfLink(href);
                          if (pageMatch.key === active.key) {
                            // The same page in another state: the page is already open.
                            if (state !== undefined) frame.contentWindow?.postMessage({ kanvasState: state }, "*");
                            return;
                          }
                          pendingState.current = state;
                          onSelect(pageMatch.key);
                        });
                        attachInlineTextEditor(doc, {
                          canEdit: () => !annotateOpenRef.current,
                          isTextEditMode: () => textEditModeRef.current,
                          getHtml: () => activeHtmlRef.current,
                          onCommit: (nextHtml) => commitHtmlRef.current(nextHtml),
                          onUndo: () => undoHtmlRef.current(),
                          onRedo: () => redoHtmlRef.current(),
                          onAnnotate: (target) => annotateRef.current?.(target),
                        });
                      } catch {
                        // ignore cross-origin access
                      }
                    }}
                  />
                )
              ) : proxiedSrc ? (
                <iframe
                  ref={iframeRef}
                  key={`${active.key}:${reloadNonce}`}
                  title={rawUrl}
                  src={proxiedSrc}
                  className="ws-iframe"
                />
              ) : (
                <div className="empty">
                  <div className="empty-mark">
                    <Icon name="monitor" size={24} />
                  </div>
                  <p>
                    {tr(
                      "Enter a URL in the top bar for 1:1 live preview.",
                      "Masukkan URL di bar atas untuk live preview 1:1.",
                    )}
                  </p>
                </div>
              )}
            </div>
            {active?.kind === "design" && viewport !== "desktop" && !fixedSize && (
              <div className={viewport === "mobile" ? "page-map-slot phone" : "page-map-slot tablet"}>
                <PageMap frame={iframeRef.current} loaded={frameLoads} html={activeHtml} pageKey={active.key} stage={stageEl} deviceHeight={viewport === "mobile" ? 980 : 1226} />
              </div>
            )}
          </div>
        )}
        {(view === "pages" || pagesKept) && (
          <div className="ws-pages-shell" hidden={view !== "pages"}>
            <div ref={fullpageRef} className="ws-fullpage ws-fullpage-pages">
              <div className="ws-fullpage-inner ws-fullpage-wide">{renderInspectorContent("pages")}</div>
            </div>
            {placed.some((item) => item.kind === "design") && (
              <div className="design-toolbar" role="toolbar" aria-label={tr("Canvas tools", "Alat kanvas")}>
                <button
                  type="button"
                  className="design-tool-btn icon active"
                  data-tooltip={tr("Select", "Pilih")}
                  aria-label={tr("Select", "Pilih")}
                  aria-pressed="true"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 4l13 7-6 2-3 6-4-15z" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="design-tool-btn icon"
                  data-tooltip={tr("New design", "Desain baru")}
                  aria-label={tr("New design", "Desain baru")}
                  onClick={() => addFabRef.current?.click()}
                >
                  <Icon name="frame" size={16} />
                </button>
                <span className="design-toolbar-sep" aria-hidden="true" />
                <button
                  type="button"
                  className="design-tool-btn icon"
                  data-tooltip={tr("Prototype", "Prototipe")}
                  aria-label={tr("Prototype", "Prototipe")}
                  onClick={() => setView("preview")}
                >
                  <Icon name="play" size={16} />
                </button>
              </div>
            )}
            {placed.some((item) => item.kind === "design") && (
              <button
                ref={addFabRef}
                type="button"
                className={sizePickerPos ? "ws-canvas-fab active" : "ws-canvas-fab"}
                aria-expanded={sizePickerPos !== null}
                title={tr("New design", "Desain baru")}
                onClick={() => {
                  if (sizePickerPos) {
                    setSizePickerPos(null);
                    return;
                  }
                  const rect = addFabRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  setSizePickerPos({
                    bottom: Math.max(12, window.innerHeight - rect.top + 10),
                    right: Math.max(12, window.innerWidth - rect.right),
                  });
                }}
              >
                <Icon name="plus" size={15} />
                <span>{tr("New design", "New design")}</span>
              </button>
            )}
            {sizePickerPos &&
              createPortal(
                <div
                  ref={sizePopRef}
                  className="pr-size-pop sz-pop"
                  style={{ bottom: sizePickerPos.bottom, right: sizePickerPos.right }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <SizePicker
                    onPick={(size) => {
                      setSizePickerPos(null);
                      shouldScrollNewDesignRef.current = true;
                      if (onCreatePage) onCreatePage(size);
                      else onAddBlank();
                    }}
                  />
                </div>,
                document.body,
              )}
          </div>
        )}
        {view === "hub" && (
          <div className="ws-fullpage">
            <CanvasHub
              key={openHubNonce}
              rootDir={canvasRootDir ?? projectDir}
              initialDir={hubStartDir}
              activeDir={projectDir}
              onOpenProject={(dir) => {
                onSelectCanvasDir?.(dir);
                setView("pages");
              }}
              onMoveProject={onMoveCanvasDir}
            />
          </div>
        )}
        {(view === "styles" || view === "code") && (
          <div className="ws-fullpage">
            <div
              className={
                view === "code"
                  ? "ws-fullpage-inner ws-fullpage-code"
                  : "ws-fullpage-inner ws-fullpage-wide"
              }
            >
              {renderInspectorContent(view)}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
