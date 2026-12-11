import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "../chat/useDismiss";
import { QUICK_ACTIONS } from "./instructions";
import { Icon, type IconName } from "../icons";
import type { PageCamera } from "../preview/pageEngine";
import type { LaidSection } from "./sections";
import { PRESENTABLE, type SectionKind } from "./meta";
import { useCameraLayer, type View } from "./useCameraLayer";

const KIND_ICON: Record<SectionKind, IconName> = { app: "smartphone", web: "globe", slides: "slides", document: "file", social: "post", banner: "image" };
const KIND_LABEL: Record<SectionKind, string> = { app: "App", web: "Web", slides: "Slides", document: "Document", social: "Social", banner: "Banners" };

interface SectionLayerProps {
  /** `back` is the soft area behind the pages; `front` is the label with its buttons, above them. */
  part: "back" | "front";
  sections: LaidSection[];
  camera: PageCamera;
  selectedId: string | null;
  /** How many things are wrong with each section's flow. */
  issues: Record<string, number>;
  onSelect: (id: string) => void;
  /** Where a section was dropped, as how far it moved in canvas pixels. */
  onMove: (id: string, dx: number, dy: number) => void;
  onArrange: (id: string) => void;
  onPlay: (id: string) => void;
  onFix: (id: string) => void;
  /** Ask the agent to re-check every page of the section and rebuild its prototype. */
  onRebuild: (id: string) => void;
  /** Ask the agent for one of the quick actions (micro-interactions, motion, states) on a section. */
  onQuickAction: (id: string, action: string) => void;
  /** The gap adjuster of each design (a share of the usual gap, per axis), the designs that show it, and what it does. */
  gaps: Record<string, { x?: number; y?: number }>;
  gapShownFor: string[];
  onGap: (id: string, axis: "x" | "y", value: number) => void;
}

const GAP_MIN = 0.3;
const GAP_MAX = 3;
const clampGap = (value: number) => Math.min(GAP_MAX, Math.max(GAP_MIN, Math.round(value * 20) / 20));

/** One axis of the gap adjuster: a value to drag sideways (or step with − and +, or double-click to reset), in per cent of the usual gap. */
function GapField({ axis, value, onChange }: { axis: "x" | "y"; value: number; onChange: (value: number) => void }) {
  const scrub = useRef<{ x: number; start: number } | null>(null);
  return (
    <div className="sec-gap-field" data-tooltip={axis === "x" ? "Space between columns" : "Space between rows"}>
      <Icon name={axis === "x" ? "gapX" : "gapY"} size={14} />
      <button type="button" aria-label="Less" onClick={() => onChange(clampGap(value - 0.1))}>
        −
      </button>
      <span
        className="sec-gap-value"
        role="spinbutton"
        aria-valuenow={Math.round(value * 100)}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          scrub.current = { x: event.clientX, start: value };
        }}
        onPointerMove={(event) => {
          const state = scrub.current;
          if (!state || event.buttons !== 1) return;
          onChange(clampGap(state.start + (event.clientX - state.x) / 200));
        }}
        onPointerUp={() => {
          scrub.current = null;
        }}
        onDoubleClick={() => onChange(1)}
      >
        {Math.round(value * 100)}%
      </span>
      <button type="button" aria-label="More" onClick={() => onChange(clampGap(value + 0.1))}>
        +
      </button>
    </div>
  );
}

/**
 * Each design in the project as a named area on the canvas: a soft panel around its pages and, above it, its label (kind, name,
 * number of pages) with Play, Arrange and a flag when its flow has a problem. Dragging the label moves the whole section.
 */
export function SectionLayer({ part, sections, camera, selectedId, issues, onSelect, onMove, onArrange, onPlay, onFix, onRebuild, onQuickAction, gaps, gapShownFor, onGap }: SectionLayerProps) {
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLElement | null>(null);
  useDismiss(menu !== null, menuRef, () => setMenu(null), buttonRef);
  const drag = useRef<{ id: string; x: number; y: number; scale: number; el: HTMLElement } | null>(null);
  const box = useCameraLayer<HTMLDivElement>(camera, (view: View, room) => {
    const layer = box.current;
    if (!layer) return;
    const z = view.scale;
    layer.querySelectorAll<HTMLElement>("[data-sec]").forEach((el) => {
      const item = sections.find((entry) => entry.section.id === el.dataset.sec);
      if (!item) return;
      const { rect } = item;
      const x = view.x + rect.x * z;
      const y = view.y + rect.y * z;
      const w = rect.width * z;
      const h = rect.height * z;
      const visible = x < layer.clientWidth + room.x && y < layer.clientHeight + room.y && x + w > -room.x && y + h > -room.y;
      el.style.display = visible ? "" : "none";
      if (!visible) return;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.setProperty("--z", String(z));
      el.style.transform = `translate(${x}px, ${y}px)`;
    });
  });

  return (
    <div ref={box} className={part === "back" ? "sec-layer sec-back" : "sec-layer sec-front"} aria-hidden={part === "back" ? true : undefined}>
      {sections.map(({ section }) => {
        const problems = issues[section.id] ?? 0;
        return (
          <div key={section.id} data-sec={section.id} className={section.id === selectedId ? "sec selected" : "sec"}>
            {part === "front" && gapShownFor.includes(section.id) && (
              <div className="sec-gap">
                <GapField axis="x" value={gaps[section.id]?.x ?? 1} onChange={(value) => onGap(section.id, "x", value)} />
                <GapField axis="y" value={gaps[section.id]?.y ?? 1} onChange={(value) => onGap(section.id, "y", value)} />
              </div>
            )}
            {part === "front" && (
              <div className="sec-chip">
                <button
                  type="button"
                  className="sec-name"
                  title={`${section.name}: drag to move this design; click to select it`}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    const el = (event.currentTarget.closest("[data-sec]") as HTMLElement) ?? event.currentTarget;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    drag.current = { id: section.id, x: event.clientX, y: event.clientY, scale: camera.latest.current.scale, el };
                    onSelect(section.id);
                  }}
                  onPointerMove={(event) => {
                    const state = drag.current;
                    if (!state || event.buttons !== 1) return;
                    state.el.style.translate = `${event.clientX - state.x}px ${event.clientY - state.y}px`;
                  }}
                  onPointerUp={(event) => {
                    const state = drag.current;
                    drag.current = null;
                    if (!state) return;
                    state.el.style.translate = "";
                    const dx = (event.clientX - state.x) / state.scale;
                    const dy = (event.clientY - state.y) / state.scale;
                    if (Math.abs(dx) + Math.abs(dy) > 3 / state.scale) onMove(state.id, dx, dy);
                  }}
                >
                  <Icon name={KIND_ICON[section.kind]} size={14} />
                  <span className="sec-title">{section.name}</span>
                  <span className="sec-meta">
                    {KIND_LABEL[section.kind]} · {section.pages.length}
                  </span>
                </button>
                {problems > 0 && (
                  <button type="button" className="sec-btn sec-warn" data-tooltip={`${problems} flow ${problems === 1 ? "issue" : "issues"}: ask the agent to fix`} onClick={() => onFix(section.id)}>
                    <Icon name="alert" size={14} />
                    <span>{problems}</span>
                  </button>
                )}
                {section.kind !== "banner" && (
                  <button type="button" className="sec-btn" data-tooltip={PRESENTABLE.includes(section.kind) ? "Present" : "Play prototype"} aria-label="Play" onClick={() => onPlay(section.id)}>
                    <Icon name="play" size={13} />
                  </button>
                )}
                {(section.kind === "app" || section.kind === "web") && (
                  <button
                    type="button"
                    className={menu?.id === section.id ? "sec-btn sec-quick active" : "sec-btn sec-quick"}
                    aria-haspopup="menu"
                    aria-expanded={menu?.id === section.id}
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      buttonRef.current = event.currentTarget;
                      setMenu((open) => (open?.id === section.id ? null : { id: section.id, x: rect.left, y: rect.bottom + 6 }));
                    }}
                  >
                    <Icon name="zap" size={14} />
                    <span>Quick actions</span>
                  </button>
                )}
                {section.kind !== "banner" && (
                  <button type="button" className="sec-btn" data-tooltip="Rebuild the prototype with the agent" aria-label="Rebuild prototype" onClick={() => onRebuild(section.id)}>
                    <Icon name="sparkle" size={14} />
                  </button>
                )}
                <button type="button" className="sec-btn" data-tooltip="Arrange pages in order" aria-label="Arrange" onClick={() => onArrange(section.id)}>
                  <Icon name="layout" size={14} />
                </button>
              </div>
            )}
          </div>
        );
      })}
      {menu &&
        createPortal(
          <div ref={menuRef} className="sec-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
            {QUICK_ACTIONS.map((action) => (
              <button
                key={action.id}
                type="button"
                role="menuitem"
                className="sec-menu-item"
                onClick={() => {
                  setMenu(null);
                  onQuickAction(menu.id, action.id);
                }}
              >
                <span className="sec-menu-label">{action.label}</span>
                <span className="sec-menu-hint">{action.hint}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
