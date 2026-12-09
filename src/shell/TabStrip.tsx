import { useLayoutEffect, useRef, useState } from "react";
import { useLang } from "../i18n";
import { Icon } from "../icons";

export interface TabInfo {
  id: string;
  title: string;
  running: boolean;
}

export type CanvasMode = "frame" | "live";

interface TabStripProps {
  tabs: TabInfo[];
  activeId: string | null;
  sidebarOpen: boolean;
  initial: string;
  accountOpen: boolean;
  showCanvasMode?: boolean;
  canvasMode: CanvasMode;
  onCanvasMode: (mode: CanvasMode) => void;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
  onAccount: () => void;
}

export function TabStrip({
  tabs,
  activeId,
  sidebarOpen,
  initial,
  accountOpen,
  showCanvasMode = false,
  canvasMode,
  onCanvasMode,
  onActivate,
  onClose,
  onNew,
  onAccount,
}: TabStripProps) {
  const { tr, lang } = useLang();
  const modeRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState<{ left: number; width: number }>({
    left: 4,
    width: 0,
  });

  useLayoutEffect(() => {
    if (!showCanvasMode) return;
    const activeBtn = modeRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (!activeBtn) return;
    setIndicator({ left: activeBtn.offsetLeft, width: activeBtn.offsetWidth });
  }, [canvasMode, showCanvasMode, lang]);

  return (
    <header className={sidebarOpen ? "tabstrip" : "tabstrip tabstrip-inset"} data-tauri-drag-region>
      <div className="tabs" role="tablist" aria-label={tr("Project tabs", "Tab proyek")} data-tauri-drag-region>
        {tabs.map((tab) => {
          const selected = tab.id === activeId;
          return (
            <div
              key={tab.id}
              role="tab"
              tabIndex={0}
              aria-selected={selected}
              className={selected ? "tab-item active" : "tab-item"}
              onClick={() => onActivate(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter") onActivate(tab.id);
              }}
            >
              <span className={tab.running ? "tab-dot live" : "tab-dot"} aria-hidden="true" />
              <span className="tab-title">{tab.title}</span>
              <button
                type="button"
                className="tab-close"
                aria-label={tr(`Close ${tab.title}`, `Tutup ${tab.title}`)}
                title={tr("Close tab", "Tutup tab")}
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.id);
                }}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="icon-btn"
          aria-label={tr("New project", "Proyek baru")}
          title={tr("New project", "Proyek baru")}
          onClick={onNew}
        >
          <Icon name="plus" size={16} />
        </button>
      </div>
      {showCanvasMode && (
        <div
          ref={modeRef}
          className="canvas-mode-slider"
          role="tablist"
          aria-label={tr("Canvas mode", "Mode kanvas")}
        >
          {indicator.width > 0 && (
            <span
              className="canvas-mode-indicator"
              aria-hidden="true"
              style={{
                width: indicator.width,
                transform: `translateX(${indicator.left - 4}px)`,
              }}
            />
          )}
          <button
            type="button"
            role="tab"
            aria-selected={canvasMode === "live"}
            className={canvasMode === "live" ? "canvas-mode-tab active" : "canvas-mode-tab"}
            onClick={() => onCanvasMode("live")}
          >
            Live Web
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={canvasMode === "frame"}
            className={canvasMode === "frame" ? "canvas-mode-tab active" : "canvas-mode-tab"}
            onClick={() => onCanvasMode("frame")}
          >
            {tr("Design Frame", "Frame Desain")}
          </button>
        </div>
      )}
      <button
        type="button"
        className="avatar"
        data-account-trigger
        aria-label={tr("Account", "Akun")}
        aria-expanded={accountOpen}
        onClick={onAccount}
      >
        {initial}
      </button>
    </header>
  );
}
