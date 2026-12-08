import { useEffect, useMemo, useRef, useState } from "react";
import { proxyUrl, writeProjectHtml } from "../agent";
import { useDismiss } from "../chat/useDismiss";
import { Icon } from "../icons";
import type { PlacedFrame } from "./frames";
import {
  applyFontPairingToHtml,
  extractStylesFromHtml,
  FONT_PAIRINGS,
  replaceHexColorInHtml,
} from "./styleExtractor";

type ViewportMode = "desktop" | "tablet" | "mobile";
type InspectorTab = "none" | "styles" | "design" | "code";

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
  const [viewport, setViewport] = useState<ViewportMode>("desktop");
  const [inspector, setInspector] = useState<InspectorTab>("styles");
  const [urlDraft, setUrlDraft] = useState("");
  const [proxiedSrc, setProxiedSrc] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [navHistory, setNavHistory] = useState<string[]>([]);
  const [navIndex, setNavIndex] = useState(-1);
  const pageMenuRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  useDismiss(pageMenuOpen, pageMenuRef, () => setPageMenuOpen(false));

  const active =
    placed.find((item) => item.key === selectedKey) ?? placed[0] ?? null;

  const activeHtml =
    active?.kind === "design" && active.page !== undefined
      ? htmls[active.page]
      : undefined;

  const rawUrl = active?.kind === "url" ? active.url?.url ?? "" : "";

  useEffect(() => {
    setUrlDraft(rawUrl);
    if (!rawUrl) {
      setProxiedSrc("");
      return;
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
  }, [rawUrl, reloadNonce]);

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
    if (!active?.url) return;
    const trimmed = urlDraft.trim();
    const normalized =
      trimmed && !/^https?:\/\//i.test(trimmed) ? `http://${trimmed}` : trimmed;
    setUrlDraft(normalized);
    if (normalized !== active.url.url) onUrl(active.url.id, normalized);
  };

  const goBack = () => {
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

  const labelOf = (item: PlacedFrame | null) =>
    !item
      ? "Belum ada halaman"
      : item.kind === "design"
        ? item.page ?? "index.html"
        : item.url?.url
          ? item.url.url.replace(/^https?:\/\//, "")
          : "URL Baru";

  return (
    <div className="webstudio">
      <header className="ws-topbar">
        <div className="ws-pages">
          <div className="ws-dropdown" ref={pageMenuRef}>
            <button
              type="button"
              className="ws-dropdown-trigger"
              aria-haspopup="listbox"
              aria-expanded={pageMenuOpen}
              onClick={() => setPageMenuOpen((open) => !open)}
            >
              <Icon name={active?.kind === "url" ? "monitor" : "code"} size={13} />
              <span className="ws-dropdown-label">{labelOf(active)}</span>
              <Icon name="chevronDown" size={13} />
            </button>
            {pageMenuOpen && (
              <div className="ws-dropdown-menu" role="listbox" aria-label="Pilih halaman atau URL">
                {placed.length === 0 ? (
                  <div className="ws-dropdown-empty">Belum ada halaman</div>
                ) : (
                  placed.map((item) => {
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
                          setPageMenuOpen(false);
                        }}
                      >
                        <Icon name={item.kind === "url" ? "monitor" : "code"} size={13} />
                        <span className="ws-dropdown-item-label">{labelOf(item)}</span>
                        {isSelected && <Icon name="check" size={13} />}
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            className="ws-icon-btn"
            onClick={onAddBlank}
            title="Tambah halaman HTML"
          >
            + HTML
          </button>
          <button
            type="button"
            className="ws-icon-btn"
            onClick={onAddUrl}
            title="Tambah Live URL"
          >
            + URL
          </button>
        </div>

        {active?.kind === "url" && (
          <form
            className="ws-top-url"
            onSubmit={(e) => {
              e.preventDefault();
              commitUrl();
            }}
          >
            <button
              type="button"
              className="ws-nav-btn"
              onClick={goBack}
              title="Kembali"
              aria-label="Kembali"
            >
              ←
            </button>
            <button
              type="button"
              className="ws-nav-btn"
              onClick={goForward}
              title="Maju"
              aria-label="Maju"
            >
              →
            </button>
            <button
              type="button"
              className="ws-nav-btn"
              onClick={() => setReloadNonce((n) => n + 1)}
              title="Muat ulang"
              aria-label="Muat ulang"
            >
              <Icon name="refresh" size={13} />
            </button>
            <input
              type="text"
              className="ws-top-url-input"
              value={urlDraft}
              placeholder="http://localhost:7020"
              aria-label="URL pratinjau"
              onChange={(e) => setUrlDraft(e.target.value)}
              onBlur={commitUrl}
            />
          </form>
        )}

        <div className="ws-viewports" role="group" aria-label="Ukuran layar">
          {(["desktop", "tablet", "mobile"] as ViewportMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              className={viewport === mode ? "ws-vp-btn active" : "ws-vp-btn"}
              onClick={() => setViewport(mode)}
            >
              {mode === "desktop" ? "Desktop" : mode === "tablet" ? "Tablet" : "Mobile"}
            </button>
          ))}
        </div>

        <div className="ws-right-actions">
          <button
            type="button"
            className={annotateOpen ? "ws-vp-btn active" : "ws-vp-btn"}
            onClick={onToggleAnnotate}
            title="Annotate elemen"
          >
            <Icon name="annotate" size={14} />
            <span>Annotate</span>
          </button>
          <div className="ws-inspector-tabs" role="tablist" aria-label="Panel desain">
            {(["styles", "design", "code"] as InspectorTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={inspector === tab}
                className={inspector === tab ? "ws-tab-btn active" : "ws-tab-btn"}
                onClick={() => setInspector((prev) => (prev === tab ? "none" : tab))}
              >
                {tab === "styles" ? "Styles" : tab === "design" ? "Design" : "Code"}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="ws-body">
        <div className="ws-stage">
          <div className="ws-frame-wrap" style={{ maxWidth: VIEWPORT_WIDTHS[viewport] }}>
            {!active ? (
              <div className="empty">
                <h3>Belum ada halaman</h3>
                <p>Jelaskan website di chat atau tambah halaman HTML / Live URL.</p>
              </div>
            ) : active.kind === "design" ? (
              activeHtml === undefined ? (
                <div className="empty">
                  <p>Memuat halaman...</p>
                </div>
              ) : (
                <iframe
                  ref={iframeRef}
                  key={`${active.key}:${reloadNonce}`}
                  title={active.page ?? "Preview"}
                  srcDoc={activeHtml}
                  sandbox="allow-scripts allow-same-origin"
                  className="ws-iframe"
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
                <p>Masukkan URL di bar atas untuk live preview 1:1.</p>
              </div>
            )}
          </div>
        </div>

        {inspector !== "none" && (
          <aside className="ws-inspector" aria-label="Inspector Desain">
            {inspector === "styles" && (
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

                <div className="ws-sec-head">
                  <span>COLORS</span>
                  {styles.colors.length > 0 && (
                    <button
                      type="button"
                      className="ws-mini-btn"
                      onClick={() => copyText("colors", styles.colors.join(", "))}
                    >
                      {copied === "colors" ? "Disalin!" : "Copy"}
                    </button>
                  )}
                </div>
                <div className="ws-colors-grid">
                  {styles.colors.length === 0 ? (
                    <span className="ws-muted">Belum ada warna hex terdeteksi.</span>
                  ) : (
                    styles.colors.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        className="ws-color-chip"
                        onClick={() => copyText(hex, hex)}
                        title={`Klik untuk salin ${hex}`}
                      >
                        <span className="ws-swatch" style={{ background: hex }} />
                        <span>{copied === hex ? "Copied" : hex}</span>
                      </button>
                    ))
                  )}
                </div>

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
            )}

            {inspector === "design" && (
              <div className="ws-panel">
                {active?.kind !== "design" || activeHtml === undefined ? (
                  <p className="ws-muted">
                    Panel Design 1-klik tersedia untuk halaman HTML lokal (`index.html`, dll).
                  </p>
                ) : (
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
              </div>
            )}

            {inspector === "code" && (
              <div className="ws-panel ws-code-panel">
                <div className="ws-sec-head">
                  <span>PURE HTML</span>
                  {activeHtml && (
                    <button
                      type="button"
                      className="ws-mini-btn"
                      onClick={() => copyText("html", activeHtml)}
                    >
                      {copied === "html" ? "Disalin!" : "Copy HTML"}
                    </button>
                  )}
                </div>
                <pre className="ws-code-pre">{activeHtml ?? "// Pilih halaman HTML untuk melihat kode."}</pre>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
