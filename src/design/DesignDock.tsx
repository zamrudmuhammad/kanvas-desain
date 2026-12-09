import { useRef, useState } from "react";
import { useDismiss } from "../chat/useDismiss";
import { useLang } from "../i18n";
import { Icon } from "../icons";
import { FRAME_PRESET_GROUPS, type FramePreset } from "./DesignToolbar";
import type { DesignFrameNode, DesignSelection } from "./scene";

interface DesignDockProps {
  frames: DesignFrameNode[];
  selection: DesignSelection;
  onSelectFrame: (frame: DesignFrameNode) => void;
  onAddFrame: (preset?: FramePreset) => void;
}

const THUMB_MAX_W = 72;
const THUMB_MAX_H = 44;

export function DesignDock({
  frames,
  selection,
  onSelectFrame,
  onAddFrame,
}: DesignDockProps) {
  const { tr } = useLang();
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const dockRef = useRef<HTMLDivElement>(null);
  useDismiss(menuOpen, dockRef, () => setMenuOpen(false));
  const activeFrameId = selection[0]?.frameId ?? null;

  const renderPresetMenu = () =>
    menuOpen && (
      <div
        className="design-frame-popover design-dock-frame-popover"
        role="menu"
        aria-label={tr("Frame templates", "Template frame")}
      >
        {FRAME_PRESET_GROUPS.map((group) => (
          <div key={group.category} className="design-frame-group">
            <span className="design-frame-cat">{group.category}</span>
            {group.items.map((preset) => (
              <button
                key={preset.name}
                type="button"
                role="menuitem"
                className="design-frame-item"
                onClick={() => {
                  onAddFrame(preset);
                  setMenuOpen(false);
                }}
              >
                <span>{preset.name}</span>
                <small>{`${preset.width}×${preset.height}`}</small>
              </button>
            ))}
          </div>
        ))}
      </div>
    );

  return (
    <div ref={dockRef} className={collapsed ? "design-bottom-panel compact" : "design-bottom-panel"}>
      <div className="design-dock-left">
        {collapsed ? (
          <div className="design-compact-strip" role="list" aria-label={tr("Design frames", "Daftar Frame Desain")}>
            {frames.map((frame, index) => {
              const isActive = frame.id === activeFrameId;
              return (
                <button
                  key={frame.id}
                  type="button"
                  role="listitem"
                  className={isActive ? "design-compact-pill active" : "design-compact-pill"}
                  aria-current={isActive ? "true" : undefined}
                  title={`${frame.name} (${Math.round(frame.width)}×${Math.round(frame.height)})`}
                  onClick={() => onSelectFrame(frame)}
                >
                  {index + 1}
                </button>
              );
            })}
            <button
              type="button"
              className="design-compact-pill add"
              aria-label={tr("Add Design Frame", "Tambah Design Frame")}
              aria-expanded={menuOpen}
              title={tr("Add Design Frame", "Tambah Design Frame")}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Icon name="plus" size={13} />
            </button>
            <button
              type="button"
              className="design-compact-pill"
              onClick={() => {
                setMenuOpen(false);
                setCollapsed(false);
              }}
              aria-label={tr("Expand bar", "Perluas bilah")}
              title={tr("Expand bar", "Perluas bilah")}
              aria-expanded={false}
            >
              <Icon name="chevronUp" size={13} />
            </button>
          </div>
        ) : (
          <>
            <div className="page-strip" role="list" aria-label={tr("Design frames", "Daftar Frame Desain")}>
              {frames.map((frame, index) => {
                const ratio = Math.min(
                  THUMB_MAX_W / Math.max(1, frame.width),
                  THUMB_MAX_H / Math.max(1, frame.height),
                );
                const w = Math.max(48, Math.round(frame.width * ratio));
                const h = Math.max(36, Math.round(frame.height * ratio));
                const isActive = frame.id === activeFrameId;
                return (
                  <button
                    key={frame.id}
                    type="button"
                    role="listitem"
                    className={isActive ? "page-thumb active" : "page-thumb"}
                    aria-current={isActive ? "true" : undefined}
                    title={`${frame.name} (${Math.round(frame.width)}×${Math.round(frame.height)})`}
                    onClick={() => onSelectFrame(frame)}
                  >
                    <span
                      className="page-thumb-frame"
                      style={{
                        width: w,
                        height: h,
                        background: frame.fill,
                        borderColor: frame.stroke ?? "rgba(0, 0, 0, 0.08)",
                      }}
                    >
                      <span className="page-thumb-label">{index + 1}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="design-dock-actions">
              <button
                type="button"
                className="design-dock-action-btn"
                aria-label={tr("Add Design Frame", "Tambah Design Frame")}
                aria-expanded={menuOpen}
                title={tr("Add Design Frame", "Tambah Design Frame")}
                onClick={() => setMenuOpen((o) => !o)}
              >
                <Icon name="plus" size={15} />
              </button>
              <button
                type="button"
                className="design-dock-action-btn"
                onClick={() => {
                  setMenuOpen(false);
                  setCollapsed(true);
                }}
                aria-label={tr("Collapse bar", "Ciutkan bilah")}
                title={tr("Collapse bar", "Ciutkan bilah")}
                aria-expanded={true}
              >
                <Icon name="chevronDown" size={14} />
              </button>
              {renderPresetMenu()}
            </div>
          </>
        )}
        {collapsed && renderPresetMenu()}
      </div>
    </div>
  );
}
