import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "../chat/useDismiss";
import { QUICK_ACTIONS } from "./instructions";
import { Icon, type IconName } from "../icons";
import type { PageCamera } from "../preview/pageEngine";
import { MOVE_EVENT } from "../preview/DesignPages";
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
  gaps: Record<string, { x: number; y: number }>;
  gapShownFor: string[];
  onGap: (id: string, axis: "x" | "y", value: number) => void;
  /** Sections whose prototype flow arrows are currently hidden (shown by default). */
  hiddenFlows: Record<string, boolean>;
  onToggleFlow: (id: string) => void;
}

export const GAP_MIN = 0.4;
export const GAP_MAX = 3;

/**
 * One slider of the gap adjuster: how far apart the pages of a design are along one axis, from close together to far apart, as a share
 * of the usual gap. Double-click the value to put the usual gap back.
 */
function GapSlider({ axis, value, onChange }: { axis: "x" | "y"; value: number; onChange: (value: number) => void }) {
  const label = axis === "x" ? "Space between the pages, across" : "Space between the pages, down";
  return (
    <div className="sec-gap-field" data-tooltip={label}>
      <Icon name={axis === "x" ? "gapX" : "gapY"} size={14} />
      <input
        type="range"
        className="sec-gap-range"
        min={GAP_MIN}
        max={GAP_MAX}
        step={0.05}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="sec-gap-value" onDoubleClick={() => onChange(1)} title="Double-click for the usual gap">
        {Math.round(value * 100)}%
      </span>
    </div>
  );
}

/**
 * The size of a design's label and gap adjuster on screen, as a share of their normal size, for the canvas zoom `z`. They are never
 * bigger than their normal size (at 100% and above), shrink with the canvas as it is zoomed out, and stop shrinking at CHIP_MIN.
 * Below CHIP_HIDE the designs are too small to be worked on, so the controls are not drawn at all: otherwise they would swell up
 * beside the designs, which are tiny by then.
 */
export const CHIP_MIN = 0.95;
export const CHIP_HIDE = 0.12;
export const chipScale = (z: number) => Math.min(1, Math.max(CHIP_MIN, z));

/**
 * Each design in the project as a named area on the canvas: a soft panel around its pages and, above it, its label (kind, name,
 * number of pages) with Play, Arrange and a flag when its flow has a problem. Dragging the label moves the whole section.
 */
export function SectionLayer({ part, sections, camera, selectedId, issues, onSelect, onMove, onArrange, onPlay, onFix, onRebuild, onQuickAction, gaps, gapShownFor, onGap, hiddenFlows, onToggleFlow }: SectionLayerProps) {
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLElement | null>(null);
  useDismiss(menu !== null, menuRef, () => setMenu(null), buttonRef);
  const drag = useRef<{
    id: string;
    x: number;
    y: number;
    scale: number;
    moved: boolean;
    secEls: HTMLElement[];
    pages: Array<{ el: HTMLElement; fx: number; fy: number }>;
  } | null>(null);
  const stickyTimer = useRef<number>(0);
  const stickyTargets = useRef<Map<HTMLElement, string>>(new Map());

  useEffect(() => {
    return () => window.clearTimeout(stickyTimer.current);
  }, []);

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
      const zc = chipScale(z);
      el.style.setProperty("--z", String(z));
      el.style.setProperty("--zc", String(zc));
      el.style.setProperty("--zg", String(Math.min(zc, Math.max(0.55, w / 280))));
      el.dataset.small = z < CHIP_HIDE ? "1" : "";
      el.dataset.gapHide = z < CHIP_HIDE || w < 140 ? "1" : "";
      el.style.transform = `translate(${x}px, ${y}px)`;

      if (part === "front" && z >= CHIP_HIDE) {
        const chip = el.querySelector<HTMLElement>(".sec-chip");
        if (chip) {
          const pad = 12;
          const chipW = chip.offsetWidth * zc;
          const chipH = chip.offsetHeight * zc;
          const maxShiftX = Math.max(0, w - chipW);
          const shiftX = x < pad ? Math.min(maxShiftX, pad - x) : 0;
          const chipTop = y - 6 - chipH;
          const maxShiftY = Math.max(0, h - chipH - pad);
          const shiftY = chipTop < pad ? Math.min(maxShiftY, pad - chipTop) : 0;
          const nextTranslate = shiftX || shiftY ? `${shiftX}px ${shiftY}px` : "";
          const prevTarget = chip.dataset.stickyTarget ?? "";
          if (nextTranslate !== prevTarget) {
            chip.style.opacity = "0";
            stickyTargets.current.set(chip, nextTranslate);
          } else if (!stickyTargets.current.has(chip) && chip.style.opacity === "0") {
            chip.style.opacity = "";
          }
        }
      }
    });
    if (part === "front" && stickyTargets.current.size > 0) {
      window.clearTimeout(stickyTimer.current);
      stickyTimer.current = window.setTimeout(() => {
        const entries = Array.from(stickyTargets.current.entries());
        stickyTargets.current.clear();
        for (const [chip, nextTranslate] of entries) {
          chip.dataset.stickyTarget = nextTranslate;
          chip.style.translate = nextTranslate;
          void chip.offsetWidth;
          chip.style.opacity = "";
        }
      }, 500);
    }
  });

  return (
    <div ref={box} className={part === "back" ? "sec-layer sec-back" : "sec-layer sec-front"} aria-hidden={part === "back" ? true : undefined}>
      {sections.map(({ section }) => {
        const problems = issues[section.id] ?? 0;
        return (
          <div key={section.id} data-sec={section.id} className={section.id === selectedId ? "sec selected" : "sec"}>
            {part === "front" && gapShownFor.includes(section.id) && (
              <div className="sec-gap">
                <GapSlider axis="x" value={gaps[section.id]?.x ?? 1} onChange={(value) => onGap(section.id, "x", value)} />
                <GapSlider axis="y" value={gaps[section.id]?.y ?? 1} onChange={(value) => onGap(section.id, "y", value)} />
              </div>
            )}
            {part === "front" && (
              <div
                className="sec-chip"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  className="sec-name"
                  title={`${section.name}: drag to move this design; click to select it`}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.stopPropagation();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    const secEls = Array.from(document.querySelectorAll<HTMLElement>(`[data-sec="${CSS.escape(section.id)}"]`));
                    const world = document.querySelector(".canvas-world");
                    const pages = section.pages.flatMap((key) => {
                      const pageEl = world?.querySelector<HTMLElement>(`.design-page[data-key="${CSS.escape(key)}"]`);
                      if (!pageEl) return [];
                      const fx = parseFloat(pageEl.style.getPropertyValue("--fx")) || 0;
                      const fy = parseFloat(pageEl.style.getPropertyValue("--fy")) || 0;
                      return [{ el: pageEl, fx, fy }];
                    });
                    drag.current = {
                      id: section.id,
                      x: event.clientX,
                      y: event.clientY,
                      scale: camera.latest.current.scale || 1,
                      moved: false,
                      secEls,
                      pages,
                    };
                    onSelect(section.id);
                  }}
                  onPointerMove={(event) => {
                    const state = drag.current;
                    if (!state || event.buttons !== 1) return;
                    const screenDx = event.clientX - state.x;
                    const screenDy = event.clientY - state.y;
                    if (!state.moved && Math.abs(screenDx) + Math.abs(screenDy) <= 3) return;
                    state.moved = true;
                    for (const secEl of state.secEls) {
                      secEl.style.translate = `${screenDx}px ${screenDy}px`;
                    }
                    const dx = screenDx / state.scale;
                    const dy = screenDy / state.scale;
                    for (const page of state.pages) {
                      page.el.style.setProperty("--fx", `${page.fx + dx}px`);
                      page.el.style.setProperty("--fy", `${page.fy + dy}px`);
                    }
                    if (state.pages.length > 0) window.dispatchEvent(new Event(MOVE_EVENT));
                  }}
                  onPointerUp={(event) => {
                    const state = drag.current;
                    drag.current = null;
                    if (!state) return;
                    for (const secEl of state.secEls) {
                      secEl.style.translate = "";
                    }
                    if (state.moved) {
                      const dx = (event.clientX - state.x) / state.scale;
                      const dy = (event.clientY - state.y) / state.scale;
                      onMove(state.id, dx, dy);
                    }
                  }}
                  onPointerCancel={() => {
                    const state = drag.current;
                    drag.current = null;
                    if (!state) return;
                    for (const secEl of state.secEls) {
                      secEl.style.translate = "";
                    }
                    if (state.moved) {
                      for (const page of state.pages) {
                        page.el.style.setProperty("--fx", `${page.fx}px`);
                        page.el.style.setProperty("--fy", `${page.fy}px`);
                      }
                      if (state.pages.length > 0) window.dispatchEvent(new Event(MOVE_EVENT));
                    }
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
                    <Icon name={menu?.id === section.id ? "chevronUp" : "chevronDown"} size={12} />
                  </button>
                )}
                <button type="button" className="sec-btn" data-tooltip="Arrange pages in order" aria-label="Arrange" onClick={() => onArrange(section.id)}>
                  <Icon name="layout" size={14} />
                </button>
                {(section.kind === "app" || section.kind === "web") && (
                  <button
                    type="button"
                    className={hiddenFlows[section.id] ? "sec-btn sec-proto muted" : "sec-btn sec-proto active"}
                    data-tooltip={hiddenFlows[section.id] ? "Show prototype flows" : "Hide prototype flows"}
                    aria-label={hiddenFlows[section.id] ? "Show prototype flows" : "Hide prototype flows"}
                    aria-pressed={!hiddenFlows[section.id]}
                    onClick={() => onToggleFlow(section.id)}
                  >
                    <Icon name={hiddenFlows[section.id] ? "eyeOff" : "eye"} size={14} />
                    <span>Prototype</span>
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {menu &&
        createPortal(
          <div ref={menuRef} className="sec-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
            <button
              type="button"
              role="menuitem"
              className="sec-menu-item"
              onClick={() => {
                setMenu(null);
                onRebuild(menu.id);
              }}
            >
              <span className="sec-menu-label">
                <Icon name="sparkle" size={13} />
                <span>Rebuild prototype</span>
              </span>
              <span className="sec-menu-hint">Rebuild the prototype with the agent</span>
            </button>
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
