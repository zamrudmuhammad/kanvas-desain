import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { proxyUrl, writeProjectHtml } from "../agent";
import { useLang } from "../i18n";
import { Icon, type IconName } from "../icons";
import { deviceFromHtml, type PlacedFrame } from "./frames";
import { PageMap } from "./PageMap";
import { attachInlineTextEditor } from "./inlineTextEdit";
import { StylesPanel } from "../design-system";
import { stateOfLink, withStateRuntime } from "../flow/states";
import { useInlinedHtml } from "./assetInline";
import { prepareFrameHtml } from "./motion";

type ViewportMode = "desktop" | "tablet" | "mobile";
type StudioView = "preview" | "pages" | "styles" | "code";
type PanelTab = Exclude<StudioView, "preview">;

function shortDir(dir: string): string {
  const parts = dir.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return parts.join("/") || dir;
  return parts.slice(-2).join("/");
}

function realPathLabel(dir: string): string {
  return dir.replace(/^\/(Users|home)\/[^/]+/, "~");
}

const STUDIO_TABS: { id: PanelTab; label: string; icon: IconName }[] = [
  { id: "pages", label: "Pages", icon: "file" },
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
  selectedKey: string | null;
  annotateOpen: boolean;
  onSelect: (key: string) => void;
  onToggleAnnotate: () => void;
  onUrl: (id: string, url: string) => void;
  onAddBlank: () => void;
  onAddUrl: () => void;
  onReloadPreview: () => void;
  onAskAiElement?: (info: { label: string; description: string }) => void;
  canvasMode?: "frame" | "live";
  onCanvasModeChange?: (mode: "frame" | "live") => void;
}

const VIEWPORT_WIDTHS: Record<ViewportMode, string> = {
  desktop: "100%",
  /* An iPad Pro 11" screen (834 wide) plus its outline: 14px of bezel and a 2px stroke on each side. */
  tablet: "866px",
  /* An iPhone Pro Max screen (440 wide) plus its outline: 10px of bezel and a 2px stroke on each side. */
  mobile: "464px",
};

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
  selectedKey,
  annotateOpen,
  onSelect,
  onToggleAnnotate,
  onUrl,
  onAddBlank,
  onAddUrl,
  onReloadPreview,
  onAskAiElement,
  canvasMode = "live",
  onCanvasModeChange,
}: WebStudioProps) {
  const { tr } = useLang();
  const [viewport, setViewport] = useState<ViewportMode>("desktop");
  const [view, setView] = useState<StudioView>("preview");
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
  const viewTabsRef = useRef<HTMLDivElement>(null);
  const skipBlurCommitRef = useRef(false);
  const [tabIndicator, setTabIndicator] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  }>({ left: 4, top: 4, width: 0, height: 0 });

  useLayoutEffect(() => {
    const container = viewTabsRef.current;
    if (!container) return;
    const sync = () => {
      const activeBtn = container.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      if (!activeBtn) return;
      setTabIndicator({
        left: activeBtn.offsetLeft,
        top: activeBtn.offsetTop,
        width: activeBtn.offsetWidth,
        height: activeBtn.offsetHeight,
      });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(container);
    const activeBtn = container.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (activeBtn) ro.observe(activeBtn);
    return () => ro.disconnect();
  }, [view, canvasMode, toolbarTarget]);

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
  const askAiRef = useRef(onAskAiElement);
  askAiRef.current = onAskAiElement;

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
      const liveUrls = placed.filter((item) => item.kind === "url");
      const renderPageButton = (item: PlacedFrame) => {
        const isSelected = item.key === active?.key;
        return (
          <button
            key={item.key}
            type="button"
            role="option"
            aria-selected={isSelected}
            className={isSelected ? "ws-dropdown-item active" : "ws-dropdown-item"}
            onClick={() => {
              onSelect(item.key);
              setView("preview");
            }}
          >
            <Icon name={item.kind === "url" ? "monitor" : "code"} size={13} />
            <span className="ws-dropdown-item-label">{labelOf(item)}</span>
            {isSelected && <Icon name="check" size={13} />}
          </button>
        );
      };

      return (
        <div className="ws-panel">
          <div className="ws-sec-head">
            <span>{tr("HTML PAGES", "HALAMAN HTML")}</span>
            <button
              type="button"
              className="ws-mini-btn"
              onClick={onAddBlank}
              title={tr("Add HTML page", "Tambah halaman HTML")}
            >
              + HTML
            </button>
          </div>
          <div className="ws-dir-info" title={projectDir}>
            <Icon name="folder" size={12} />
            <span>{shortDir(projectDir)}</span>
          </div>
          <div className="ws-pages-list" role="listbox" aria-label={tr("HTML pages", "Daftar halaman HTML")}>
            {htmlPages.length === 0 ? (
              <span className="ws-muted">{tr("No HTML pages yet.", "Belum ada halaman HTML.")}</span>
            ) : (
              htmlPages.map(renderPageButton)
            )}
          </div>

          <div className="ws-sec-head">
            <span>{tr("LIVE DOMAIN / DEV SERVER", "LIVE DOMAIN / DEV SERVER")}</span>
            <button
              type="button"
              className="ws-mini-btn"
              onClick={onAddUrl}
              title={tr("Add Live URL", "Tambah Live URL")}
            >
              + URL
            </button>
          </div>
          <div
            className="ws-pages-list"
            role="listbox"
            aria-label={tr("Live domains and dev servers", "Daftar live domain dan dev server")}
          >
            {liveUrls.length === 0 ? (
              <span className="ws-muted">{tr("No live URLs yet.", "Belum ada live URL.")}</span>
            ) : (
              liveUrls.map(renderPageButton)
            )}
          </div>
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
            <div
              ref={viewTabsRef}
              className="ws-view-tabs"
              data-design={canvasMode === "frame" ? "1" : undefined}
              role="tablist"
              aria-label={tr("Studio view", "Tampilan studio")}
              data-tauri-drag-region
            >
              {tabIndicator.width > 0 && (
                <span
                  className="ws-view-indicator"
                  aria-hidden="true"
                  style={{
                    width: tabIndicator.width,
                    height: tabIndicator.height,
                    transform: `translate(${tabIndicator.left}px, ${tabIndicator.top}px)`,
                  }}
                />
              )}
              {onCanvasModeChange && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={canvasMode === "frame"}
                  className={canvasMode === "frame" ? "ws-view-btn active" : "ws-view-btn"}
                  data-tooltip={tr("Design Canvas", "Kanvas Desain")}
                  data-tooltip-align="left"
                  onClick={() => onCanvasModeChange("frame")}
                >
                  <Icon name="frame" size={14} />
                  <span>Design</span>
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={canvasMode !== "frame" && view === "preview"}
                className={canvasMode !== "frame" && view === "preview" ? "ws-view-btn active" : "ws-view-btn"}
                data-tooltip={tr("Interactive Prototype & Live Preview", "Prototype Interaktif & Live Preview")}
                data-tooltip-align={onCanvasModeChange ? undefined : "left"}
                onClick={() => {
                  onCanvasModeChange?.("live");
                  setView("preview");
                }}
              >
                <Icon name="play" size={14} />
                <span>Prototype</span>
              </button>
              {STUDIO_TABS.map(({ id, label, icon }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={canvasMode !== "frame" && view === id}
                  className={
                    canvasMode !== "frame" && view === id ? "ws-view-btn ws-view-icon active" : "ws-view-btn ws-view-icon"
                  }
                  onClick={() => {
                    const alreadyLive = canvasMode !== "frame";
                    onCanvasModeChange?.("live");
                    setView((prev) => (alreadyLive && prev === id ? "preview" : id));
                  }}
                  data-tooltip={label}
                  aria-label={label}
                >
                  <Icon name={icon} size={14} />
                </button>
              ))}
            </div>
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
                        <span>{shortDir(projectDir)}</span>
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

        {view === "preview" ? (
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
                          onAskAi: (info) => askAiRef.current?.({
                            label: info.label,
                            description: `${active?.page ? `Page: ${active.page}\n` : ""}${info.description}`,
                          }),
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
        ) : (
          <div className="ws-fullpage">
            <div
              className={
                view === "code"
                  ? "ws-fullpage-inner ws-fullpage-code"
                  : view === "styles"
                    ? "ws-fullpage-inner ws-fullpage-wide"
                    : "ws-fullpage-inner"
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
