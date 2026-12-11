import { useEffect, useState, type CSSProperties } from "react";
import { projectReveal, proxyUrl } from "../agent";
import { Icon } from "../icons";
import { prepareFrameHtml } from "./motion";
import {
  DESIGN_PRESETS,
  WEB_PRESETS,
  layoutFrames,
  normalizeUrl,
  type FrameStore,
  type PlacedFrame,
} from "./frames";

function frameVars(x: number, width: number, height: number): CSSProperties {
  return { "--fx": `${x}px`, "--fw": `${width}px`, "--fh": `${height}px` } as CSSProperties;
}

interface FramesProps {
  pages: string[];
  htmls: Record<string, string>;
  store: FrameStore;
  projectDir: string | null;
  selectedKey?: string | null;
  onSelect?: (key: string) => void;
  onPreset: (key: string, preset: string) => void;
  onUrl: (id: string, url: string) => void;
  onRemove: (id: string) => void;
}

/**
 * Every frame on the canvas, in one row: design pages from the project folder, then live URL frames.
 * Frames keep their preset size; the canvas transform scales them, so each page keeps its own layout.
 */
export function Frames({
  pages,
  htmls,
  store,
  projectDir,
  selectedKey = null,
  onSelect,
  onPreset,
  onUrl,
  onRemove,
}: FramesProps) {
  const placed = layoutFrames(pages, store);
  if (placed.length === 0) {
    return (
      <div className="frame artboard" style={frameVars(0, 1440, 900)}>
        <div className="artboard-frame frame-body">
          <div className="empty">
            <span className="empty-mark">
              <Icon name="sparkle" size={22} />
            </span>
            <h3>Belum ada halaman</h3>
            <p>Jelaskan situs di chat. Halaman tampil di sini begitu agen menulisnya.</p>
          </div>
        </div>
      </div>
    );
  }
  return (
    <>
      {placed.map((item) => (
        <FrameCard
          key={item.key}
          item={item}
          html={item.page === undefined ? undefined : htmls[item.page]}
          projectDir={projectDir}
          selected={item.key === selectedKey}
          onSelect={onSelect}
          onPreset={onPreset}
          onUrl={onUrl}
          onRemove={onRemove}
        />
      ))}
    </>
  );
}

interface FrameCardProps {
  item: PlacedFrame;
  html: string | undefined;
  projectDir: string | null;
  selected: boolean;
  onSelect?: (key: string) => void;
  onPreset: (key: string, preset: string) => void;
  onUrl: (id: string, url: string) => void;
  onRemove: (id: string) => void;
}

function FrameCard({ item, html, projectDir, selected, onSelect, onPreset, onUrl, onRemove }: FrameCardProps) {
  const [mode, setMode] = useState<"preview" | "code">("preview");
  const [interactive, setInteractive] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [draft, setDraft] = useState(item.url?.url ?? "");
  const [proxiedUrl, setProxiedUrl] = useState<string | null>(null);
  const isDesign = item.kind === "design";
  const place = frameVars(item.x, item.width, item.height);
  const pointer = interactive ? "auto" : "none";

  const urlHref = item.url?.url ?? "";
  useEffect(() => {
    if (isDesign || urlHref === "") {
      setProxiedUrl(null);
      return;
    }
    let active = true;
    void proxyUrl(urlHref).then((resolved) => {
      if (active) setProxiedUrl(resolved);
    });
    return () => {
      active = false;
    };
  }, [isDesign, urlHref]);

  const options = isDesign ? [...WEB_PRESETS, ...DESIGN_PRESETS] : WEB_PRESETS;

  const presetSelect = (
    <select
      className="frame-select"
      aria-label="Ukuran frame"
      value={item.preset.id}
      onChange={(event) => onPreset(item.key, event.target.value)}
    >
      {options.map((preset) => (
        <option key={preset.id} value={preset.id}>
          {preset.label}
        </option>
      ))}
    </select>
  );

  const interactToggle = (
    <button
      type="button"
      className="frame-link"
      aria-pressed={interactive}
      title="Klik di dalam halaman"
      onClick={() => setInteractive((value) => !value)}
    >
      {interactive ? "Selesai" : "Interaksi"}
    </button>
  );

  const reloadButton = (
    <button
      type="button"
      className="icon-btn small"
      aria-label="Muat ulang"
      title="Muat ulang"
      onClick={() => setReloadKey((key) => key + 1)}
    >
      <Icon name="refresh" size={14} />
    </button>
  );

  if (isDesign && item.page !== undefined) {
    const name = item.page;
    const path = projectDir === null ? name : `${projectDir}/${name}`;
    const folder = projectDir?.split("/").pop() ?? "";
    return (
      <div
        className={selected ? "frame artboard selected" : "frame artboard"}
        style={place}
        onPointerDown={() => onSelect?.(item.key)}
      >
        <div className="frame-head">
          <Icon name="file" size={14} />
          <span className="frame-title">{name}</span>
          <button
            type="button"
            className="frame-chip"
            title={`Salin path: ${path}`}
            onClick={() => void navigator.clipboard?.writeText(path)}
          >
            {folder}/{name}
          </button>
          <button
            type="button"
            className="frame-link"
            title="Tampilkan di Finder"
            disabled={projectDir === null}
            onClick={() => {
              if (projectDir !== null) {
                projectReveal(projectDir, name).catch((error) => window.alert(String(error)));
              }
            }}
          >
            Finder
          </button>
          {presetSelect}
          <div className="segmented" role="tablist" aria-label="Mode pratinjau">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "preview"}
              onClick={() => setMode("preview")}
            >
              <Icon name="eye" size={14} />
              Pratinjau
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "code"}
              onClick={() => setMode("code")}
            >
              <Icon name="code" size={14} />
              Kode
            </button>
          </div>
          {mode === "preview" && interactToggle}
          {reloadButton}
        </div>
        <div className="artboard-frame frame-body">
          {html === undefined ? (
            <div className="empty">
              <h3>Halaman tidak bisa dibaca</h3>
              <p>{name} gagal dimuat dari folder proyek.</p>
            </div>
          ) : mode === "code" ? (
            <pre className="code artboard-code">{html}</pre>
          ) : (
            <iframe
              key={reloadKey}
              title={`Pratinjau ${name}`}
              srcDoc={prepareFrameHtml(html)}
              sandbox="allow-scripts allow-same-origin"
              className="artboard-iframe"
              style={{ pointerEvents: pointer }}
            />
          )}
        </div>
      </div>
    );
  }

  const url = item.url;
  if (url === undefined) return null;
  const commit = () => {
    const next = normalizeUrl(draft);
    setDraft(next);
    if (next !== url.url) onUrl(url.id, next);
  };

  return (
    <div
      className={selected ? "frame artboard selected" : "frame artboard"}
      style={place}
      onPointerDown={() => onSelect?.(item.key)}
    >
      <div className="frame-head">
        <Icon name="monitor" size={14} />
        <input
          className="frame-url"
          aria-label="URL halaman"
          placeholder="https://"
          value={draft}
          autoFocus={url.url === ""}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
          }}
          onBlur={commit}
        />
        {presetSelect}
        {interactToggle}
        {reloadButton}
        <button
          type="button"
          className="icon-btn small"
          aria-label="Lepas frame"
          title="Lepas frame"
          onClick={() => onRemove(url.id)}
        >
          <Icon name="x" size={12} />
        </button>
      </div>
      <div className="artboard-frame frame-body">
        {url.url === "" ? (
          <div className="empty">
            <span className="empty-mark">
              <Icon name="monitor" size={22} />
            </span>
            <h3>Masukkan URL</h3>
            <p>Ketik alamat di bar atas, lalu tekan Enter.</p>
          </div>
        ) : (
          <iframe
            key={reloadKey}
            title={url.url}
            src={proxiedUrl ?? url.url}
            sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
            className="artboard-iframe"
            style={{ pointerEvents: pointer }}
          />
        )}
      </div>
    </div>
  );
}
