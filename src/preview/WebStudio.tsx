import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { proxyUrl, writeProjectHtml } from "../agent";
import { useLang } from "../i18n";
import { Icon, type IconName } from "../icons";
import type { PlacedFrame } from "./frames";
import {
  applyFontPairingToHtml,
  extractStylesFromHtml,
  FONT_PAIRINGS,
  replaceHexColorInHtml,
} from "./styleExtractor";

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
  htmls: Record<string, string>;
  projectDir: string;
  selectedKey: string | null;
  annotateOpen: boolean;
  onSelect: (key: string) => void;
  onToggleAnnotate: () => void;
  onUrl: (id: string, url: string) => void;
  onAddBlank: () => void;
  onAddUrl: () => void;
  onReloadPreview: () => void;
}

const VIEWPORT_WIDTHS: Record<ViewportMode, string> = {
  desktop: "100%",
  tablet: "768px",
  mobile: "390px",
};

const VIEWPORT_OPTIONS: { mode: ViewportMode; label: string; icon: IconName }[] = [
  { mode: "desktop", label: "Desktop", icon: "monitor" },
  { mode: "tablet", label: "Tablet", icon: "tablet" },
  { mode: "mobile", label: "Mobile", icon: "smartphone" },
];

export function WebStudio({
  placed,
  htmls,
  projectDir,
  selectedKey,
  annotateOpen,
  onSelect,
  onToggleAnnotate,
  onUrl,
  onAddBlank,
  onAddUrl,
  onReloadPreview,
}: WebStudioProps) {
  const { tr } = useLang();
  const [viewport, setViewport] = useState<ViewportMode>("desktop");
  const [view, setView] = useState<StudioView>("preview");
  const [urlDraft, setUrlDraft] = useState("");
  const [proxiedSrc, setProxiedSrc] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  const [navHistory, setNavHistory] = useState<string[]>([]);
  const [navIndex, setNavIndex] = useState(-1);
  const [urlMenuOpen, setUrlMenuOpen] = useState(false);
  const [recentKeys, setRecentKeys] = useState<string[]>([]);
  const iframeRef = useRef<HTMLIFrameElement>(null);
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

  const styles = useMemo(() => extractStylesFromHtml(activeHtml), [activeHtml]);

  const copyText = (label: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopied(label);
    window.setTimeout(() => setCopied(null), 1500);
  };

  const commitHtmlUpdate = async (nextHtml: string) => {
    if (!active || active.kind !== "design" || !active.page) return;
    await writeProjectHtml(projectDir, active.page, nextHtml);
    onReloadPreview();
  };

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
      const canEditDesign = active?.kind === "design" && activeHtml !== undefined;
      return (
        <div className="ws-panel">
          <div className="ws-sec-head">
            <span>TYPOGRAPHY</span>
          </div>
          <div className="ws-card">
            <div className="ws-typo-row">
              <div>
                <small>Heading</small>
                <strong>{styles.fonts[0] ?? "Inter"}</strong>
              </div>
              <div>
                <small>Body</small>
                <strong>{styles.fonts[1] ?? styles.fonts[0] ?? "Inter"}</strong>
              </div>
            </div>
            <div className="ws-specimen" style={{ fontFamily: styles.fonts[0] }}>
              Aa Bb Cc Dd Ee Ff Gg · 01 02 03
            </div>
          </div>

          {canEditDesign && (
            <>
              <div className="ws-sec-head">
                <span>FONT PAIRINGS</span>
              </div>
              <div className="ws-pair-grid">
                {FONT_PAIRINGS.map((pair) => (
                  <button
                    key={pair.id}
                    type="button"
                    className={
                      styles.fonts[0]?.toLowerCase() === pair.heading.toLowerCase()
                        ? "ws-pair-btn active"
                        : "ws-pair-btn"
                    }
                    onClick={() =>
                      void commitHtmlUpdate(applyFontPairingToHtml(activeHtml, pair))
                    }
                  >
                    <strong>{pair.heading}</strong>
                    <small>{pair.body}</small>
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="ws-sec-head">
            <span>COLORS</span>
            {styles.colors.length > 0 && (
              <button
                type="button"
                className="ws-mini-btn"
                onClick={() => copyText("colors", styles.colors.join(", "))}
              >
                {copied === "colors" ? tr("Copied!", "Disalin!") : tr("Copy", "Copy")}
              </button>
            )}
          </div>
          <div className="ws-colors-grid">
            {styles.colors.length === 0 ? (
              <span className="ws-muted">{tr("No hex colors detected yet.", "Belum ada warna hex terdeteksi.")}</span>
            ) : (
              styles.colors.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  className="ws-color-chip"
                  onClick={() => copyText(hex, hex)}
                  title={tr(`Click to copy ${hex}`, `Klik untuk salin ${hex}`)}
                >
                  <span className="ws-swatch" style={{ background: hex }} />
                  <span>{copied === hex ? tr("Copied", "Copied") : hex}</span>
                </button>
              ))
            )}
          </div>

          {canEditDesign && styles.colors.length > 0 && (
            <>
              <div className="ws-sec-head">
                <span>EDIT COLORS</span>
              </div>
              <div className="ws-edit-colors">
                {styles.colors.slice(0, 8).map((hex) => (
                  <label key={hex} className="ws-edit-color-row">
                    <span className="ws-swatch" style={{ background: hex }} />
                    <span className="ws-hex-label">{hex}</span>
                    <input
                      type="color"
                      value={hex}
                      onChange={(e) =>
                        void commitHtmlUpdate(
                          replaceHexColorInHtml(activeHtml, hex, e.target.value.toUpperCase()),
                        )
                      }
                    />
                  </label>
                ))}
              </div>
            </>
          )}

          <div className="ws-sec-head">
            <span>OVERVIEW</span>
          </div>
          <div className="ws-overview-grid">
            <div className="ws-ov-box">
              <small>CSS</small>
              <strong>{styles.hasTailwind ? "Tailwind CDN" : "Custom CSS"}</strong>
            </div>
            <div className="ws-ov-box">
              <small>ICONS</small>
              <strong>{styles.hasIconify ? "Iconify" : "Inline SVG"}</strong>
            </div>
          </div>
        </div>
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
        <header className={annotateOpen ? "ws-topbar annotating" : "ws-topbar"}>
          <div className="ws-left-actions">
            <div ref={viewTabsRef} className="ws-view-tabs" role="tablist" aria-label={tr("Studio view", "Tampilan studio")}>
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
              <button
                type="button"
                role="tab"
                aria-selected={view === "preview"}
                className={view === "preview" ? "ws-view-btn active" : "ws-view-btn"}
                data-tooltip={tr("Live & HTML Preview", "Pratinjau Live & HTML")}
                data-tooltip-align="left"
                onClick={() => setView("preview")}
              >
                <Icon name="eye" size={14} />
                <span>Preview</span>
              </button>
              {STUDIO_TABS.map(({ id, label, icon }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={view === id}
                  className={
                    view === id ? "ws-view-btn ws-view-icon active" : "ws-view-btn ws-view-icon"
                  }
                  onClick={() => setView((prev) => (prev === id ? "preview" : id))}
                  data-tooltip={label}
                  aria-label={label}
                >
                  <Icon name={icon} size={14} />
                </button>
              ))}
            </div>
          </div>

          <div className="ws-center-actions">
            {view === "preview" ? (
              <form
                ref={urlFormRef}
                className="ws-top-url"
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
                  <div className="ws-center-title">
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

          <div className="ws-right-actions">
            {view === "preview" && (() => {
              const activeVp =
                VIEWPORT_OPTIONS.find((opt) => opt.mode === viewport) ?? VIEWPORT_OPTIONS[0];
              return (
                <>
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
                  <button
                    type="button"
                    className={
                      annotateOpen ? "ws-vp-btn ws-annotate-btn active" : "ws-vp-btn ws-annotate-btn"
                    }
                    onClick={onToggleAnnotate}
                    data-tooltip={
                      annotateOpen
                        ? tr("Cancel annotation (Esc)", "Batalkan anotasi (Esc)")
                        : tr("Annotate element", "Annotate elemen")
                    }
                    data-tooltip-align={annotateOpen ? undefined : "right"}
                    aria-label={
                      annotateOpen
                        ? tr("Cancel annotation", "Batalkan anotasi")
                        : tr("Annotate element", "Annotate elemen")
                    }
                  >
                    <Icon name="annotate" size={14} />
                    <span className="ws-annotate-label">{annotateOpen ? "Selecting" : "Annotate"}</span>
                  </button>
                </>
              );
            })()}
          </div>
        </header>

        {view === "preview" ? (
          <div className="ws-stage">
            <div
              className={urlMenuOpen ? "ws-stage-blur open" : "ws-stage-blur"}
              aria-hidden="true"
              onMouseDown={() => {
                setUrlMenuOpen(false);
                urlInputRef.current?.blur();
              }}
            />
            <div className="ws-frame-wrap" style={{ maxWidth: VIEWPORT_WIDTHS[viewport] }}>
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
                activeHtml === undefined ? (
                  <div className="empty">
                    <p>{tr("Loading page...", "Memuat halaman...")}</p>
                  </div>
                ) : (
                  <iframe
                    ref={iframeRef}
                    key={`${active.key}:${reloadNonce}`}
                    title={active.page ?? "Preview"}
                    srcDoc={activeHtml}
                    sandbox="allow-scripts allow-same-origin"
                    className="ws-iframe"
                    onLoad={() => {
                      const frame = iframeRef.current;
                      if (!frame) return;
                      try {
                        const win = frame.contentWindow;
                        const doc = frame.contentDocument;
                        if (win && win.location.href !== "about:srcdoc") {
                          setReloadNonce((n) => n + 1);
                          return;
                        }
                        if (!doc) return;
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
                          if (pageMatch) onSelect(pageMatch.key);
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
          </div>
        ) : (
          <div className="ws-fullpage">
            <div className={view === "code" ? "ws-fullpage-inner ws-fullpage-code" : "ws-fullpage-inner"}>
              {renderInspectorContent(view)}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
