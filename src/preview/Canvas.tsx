import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { CanvasDebug } from "./CanvasDebug";
import { useShowFps } from "../settings/general";
import { paintTiming } from "./paintTiming";

interface View {
  x: number;
  y: number;
  scale: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasHandle {
  /** Centers a rectangle in world coordinates, at a zoom that fits it (at most 100%). */
  focus(rect: Rect): void;
  /** Shifts the camera by screen pixels (used when panning from an overlay). */
  panBy(dx: number, dy: number): void;
}

const MIN_SCALE = 0.02;
const MAX_SCALE = 3;
const INITIAL_VIEW: View = { x: 96, y: 72, scale: 0.6 };
const MOVING_MS = 180;
const FOCUS_MS = 260;
const TOP_PAD = 56;
const BOTTOM_PAD = 120;
const RIGHT_PAD = 24;
const SHOW_FPS = false;

function clamp(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

function stepZoom(scale: number, dir: 1 | -1): number {
  const step =
    dir > 0
      ? scale < 0.1
        ? 0.02
        : scale < 0.25
          ? 0.05
          : scale < 1
            ? 0.1
            : 0.25
      : scale <= 0.1
        ? 0.02
        : scale <= 0.25
          ? 0.05
          : scale <= 1
            ? 0.1
            : 0.25;
  return clamp(Math.round((scale + dir * step) * 100) / 100);
}

interface CanvasProps {
  children: ReactNode;
  /** Width the chat column covers on the left of the canvas. Focus and fit keep frames clear of it. */
  leftInset: number;
  marqueeMode?: boolean;
  spacePanning?: boolean;
  onFitAll: () => void;
  onZoomSelection?: () => void;
  onBackgroundClick?: () => void;
  overlay?: ReactNode;
  /** Screen-space layer above the world (not scaled by the zoom), fed the same camera as the backdrop. */
  renderOverlay?: (camera: {
    latest: React.MutableRefObject<View>;
    subscribe: (listener: (view: View) => void) => () => void;
  }) => ReactNode;
  renderBottom?: () => ReactNode;
  /** False while the canvas is kept mounted but hidden: it must not answer the keyboard. */
  active?: boolean;
  /** Extra items at the end of the zoom menu. */
  menuExtras?: (close: () => void) => ReactNode;
  renderBackdrop?: (camera: {
    latest: React.MutableRefObject<View>;
    subscribe: (listener: (view: View) => void) => () => void;
  }) => ReactNode;
}

/**
 * Infinite canvas: wheel pans, Ctrl/⌘ + wheel zooms toward the cursor, and dragging empty space
 * (or the middle button) pans. The world carries the zoom as a transform, so every frame, iframe
 * included, is scaled as a whole and keeps its layout size.
 *
 * Input only updates `latest`; paint writes the DOM directly, so pan and zoom never render React.
 */
export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas(
  {
    children,
    leftInset,
    marqueeMode = false,
    spacePanning = false,
    onFitAll,
    onZoomSelection,
    onBackgroundClick,
    overlay,
    renderOverlay,
    renderBottom,
    renderBackdrop,
    active = true,
    menuExtras,
  },
  ref,
) {
  const root = useRef<HTMLDivElement>(null);
  const showFps = useShowFps();
  const activeRef = useRef(active);
  activeRef.current = active;
  const world = useRef<HTMLDivElement>(null);
  const spotlight = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const zoomWrapRef = useRef<HTMLDivElement>(null);
  const fps = useRef<HTMLSpanElement>(null);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const latest = useRef<View>(INITIAL_VIEW);
  const frame = useRef<number | null>(null);
  const moving = useRef<number | null>(null);
  const tween = useRef<number | null>(null);
  const drag = useRef<{ x: number; y: number; originX: number; originY: number; onEmpty: boolean } | null>(null);
  const lastVarScale = useRef<number | null>(null);
  const lastHudScale = useRef<number | null>(null);
  const cameraListeners = useRef(new Set<(view: View) => void>());

  const subscribeCamera = useCallback((listener: (view: View) => void) => {
    cameraListeners.current.add(listener);
    return () => {
      cameraListeners.current.delete(listener);
    };
  }, []);

  const syncScaleVars = useCallback((scale: number) => {
    const element = world.current;
    if (!element || lastVarScale.current === scale) return;
    lastVarScale.current = scale;
    element.style.setProperty("--s", String(scale));
    element.style.setProperty("--inv", String(1 / scale));
  }, []);

  const paint = useCallback(() => {
    frame.current = null;
    const view = latest.current;
    const element = world.current;
    // The world only holds the pages' transparent hit boxes, and while the camera pans or zooms nothing can hit them
    // (pointer events are off), so its transform is written once the camera is still: one style write less per frame, and no
    // layer for the compositor to move.
    if (element && !root.current?.classList.contains("moving")) {
      // Only a zoom needs the world on its own GPU layer. A pan keeps the plain 2D transform: switching to a GPU layer and
      // back makes WebKit rebuild every page layer, which is a visible hitch at the start and end of each pan.
      const zooming = lastVarScale.current !== null && view.scale !== lastVarScale.current;
      element.style.transform = zooming
        ? `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`
        : `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
      if (lastVarScale.current === null) syncScaleVars(view.scale);
    }
    if (lastHudScale.current !== view.scale) {
      lastHudScale.current = view.scale;
      if (label.current) label.current.textContent = `${Math.round(view.scale * 100)}%`;
    }
    const started = performance.now();
    cameraListeners.current.forEach((listener) => listener(view));
    const spent = performance.now() - started;
    paintTiming.sum += spent;
    paintTiming.count += 1;
    if (spent > paintTiming.max) paintTiming.max = spent;
  }, [syncScaleVars]);

  const commit = useCallback(() => {
    if (frame.current === null) frame.current = requestAnimationFrame(paint);
  }, [paint]);

  // Keeps the world on its own compositing layer while panning/zooming. Syncs header scale vars once input settles.
  const markMoving = useCallback(() => {
    const element = root.current;
    if (!element) return;
    element.classList.add("moving");
    if (moving.current !== null) window.clearTimeout(moving.current);
    moving.current = window.setTimeout(() => {
      element.classList.remove("moving");
      moving.current = null;
      syncScaleVars(latest.current.scale);
      commit();
    }, MOVING_MS);
  }, [syncScaleVars, commit]);

  const stopTween = useCallback(() => {
    if (tween.current !== null) {
      cancelAnimationFrame(tween.current);
      tween.current = null;
    }
  }, []);

  const animateTo = useCallback(
    (target: View) => {
      stopTween();
      const from = latest.current;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / FOCUS_MS);
        const eased = 1 - (1 - t) ** 3;
        latest.current = {
          x: from.x + (target.x - from.x) * eased,
          y: from.y + (target.y - from.y) * eased,
          scale: from.scale + (target.scale - from.scale) * eased,
        };
        commit();
        if (t < 1) {
          tween.current = requestAnimationFrame(step);
        } else {
          tween.current = null;
          syncScaleVars(target.scale);
        }
      };
      tween.current = requestAnimationFrame(step);
    },
    [commit, stopTween, syncScaleVars],
  );

  const zoomAt = useCallback(
    (px: number, py: number, next: number) => {
      const current = latest.current;
      const scale = clamp(next);
      const ratio = scale / current.scale;
      latest.current = {
        scale,
        x: px - (px - current.x) * ratio,
        y: py - (py - current.y) * ratio,
      };
      markMoving();
      commit();
    },
    [commit, markMoving],
  );

  const center = useCallback(() => {
    const rect = root.current?.getBoundingClientRect();
    return rect ? { x: rect.width / 2, y: rect.height / 2 } : { x: 0, y: 0 };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focus(rect) {
        const element = root.current;
        if (!element || rect.width <= 0 || rect.height <= 0) return;
        const box = element.getBoundingClientRect();
        // Kept mounted but hidden (Live Web is showing): there is nothing to fit to.
        if (box.width === 0 || box.height === 0) return;
        const availW = box.width - leftInset - RIGHT_PAD;
        const availH = box.height - TOP_PAD - BOTTOM_PAD;
        const scale = clamp(Math.min(1, availW / rect.width, availH / rect.height));
        animateTo({
          scale,
          x: leftInset + availW / 2 - (rect.x + rect.width / 2) * scale,
          y: TOP_PAD + availH / 2 - (rect.y + rect.height / 2) * scale,
        });
      },
      panBy(dx, dy) {
        stopTween();
        const current = latest.current;
        latest.current = { ...current, x: current.x + dx, y: current.y + dy };
        markMoving();
        commit();
      },
    }),
    [animateTo, commit, leftInset, markMoving, stopTween],
  );

  // StrictMode runs effects twice. A cancelled frame must clear frame.current, or no later paint is scheduled.
  useEffect(() => {
    paint();
    return () => {
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current);
        frame.current = null;
      }
      if (moving.current !== null) window.clearTimeout(moving.current);
      stopTween();
    };
  }, [paint, stopTween]);

  useEffect(() => {
    if (!SHOW_FPS) return;
    let id = 0;
    let last = 0;
    let total = 0;
    let count = 0;
    const loop = (now: number) => {
      if (last) {
        total += now - last;
        count++;
      }
      last = now;
      if (count === 30) {
        if (fps.current) fps.current.textContent = `${Math.round((1000 * count) / total)} fps`;
        total = 0;
        count = 0;
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest(".design-chat-drawer, .design-turn-agent-body, .canvas-debug")) {
        return;
      }
      event.preventDefault();
      stopTween();
      if (event.ctrlKey || event.metaKey) {
        const next = clamp(latest.current.scale * Math.exp(-event.deltaY * 0.004));
        if (Math.abs(next - latest.current.scale) < 0.0005) return;
        const rect = element.getBoundingClientRect();
        zoomAt(event.clientX - rect.left, event.clientY - rect.top, next);
      } else {
        const current = latest.current;
        latest.current = { ...current, x: current.x - event.deltaX, y: current.y - event.deltaY };
        markMoving();
        commit();
      }
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [commit, markMoving, stopTween, zoomAt]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const onEmpty = !(event.target as HTMLElement).closest(
      ".artboard, .chat, .canvas-zoom, .design-composer-float, .canvas-debug, .design-toolbar, .design-inspector",
    );
    const canPanLeft = event.button === 0 && (spacePanning || (onEmpty && !marqueeMode));
    if (!(event.button === 1 || canPanLeft)) return;
    event.preventDefault();
    stopTween();
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      originX: latest.current.x,
      originY: latest.current.y,
      onEmpty,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.classList.add("panning");
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    // The spotlight follows the pointer: its variables are set on the spotlight itself (on the root they would make the
    // browser recompute the style of everything in the canvas on every move), and not while the canvas is moving.
    const el = root.current;
    const light = spotlight.current;
    if (el && light && !el.classList.contains("moving")) {
      const rect = el.getBoundingClientRect();
      light.style.setProperty("--mx", `${event.clientX - rect.left}px`);
      light.style.setProperty("--my", `${event.clientY - rect.top}px`);
    }
    const origin = drag.current;
    if (!origin) return;
    const current = latest.current;
    latest.current = {
      ...current,
      x: origin.originX + event.clientX - origin.x,
      y: origin.originY + event.clientY - origin.y,
    };
    markMoving();
    commit();
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const origin = drag.current;
    drag.current = null;
    event.currentTarget.classList.remove("panning");
    if (!spacePanning && origin && origin.onEmpty && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 4) {
      onBackgroundClick?.();
    }
  };

  useEffect(() => {
    if (!zoomMenuOpen) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (!zoomWrapRef.current?.contains(event.target as Node)) setZoomMenuOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setZoomMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [zoomMenuOpen]);

  const setZoomScale = (nextScale: number) => {
    stopTween();
    const { x, y } = center();
    zoomAt(x, y, clamp(nextScale));
  };

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!activeRef.current) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (mod && (event.key === "=" || event.key === "+")) {
        event.preventDefault();
        setZoomScale(stepZoom(latest.current.scale, 1));
        return;
      }
      if (mod && event.key === "-") {
        event.preventDefault();
        setZoomScale(stepZoom(latest.current.scale, -1));
        return;
      }
      if (mod && event.key === "0") {
        event.preventDefault();
        setZoomScale(1);
        return;
      }
      if (event.shiftKey && event.code === "Digit1") {
        event.preventDefault();
        onFitAll();
        return;
      }
      if (event.shiftKey && event.code === "Digit2") {
        event.preventDefault();
        (onZoomSelection ?? onFitAll)();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onFitAll, onZoomSelection]);

  const zoomControl = (
    <div ref={zoomWrapRef} className="canvas-zoom" role="group" aria-label="Zoom">
      {zoomMenuOpen && (
        <div className="canvas-zoom-menu" role="menu" aria-label="Zoom options">
          <button
            type="button"
            role="menuitem"
            className="canvas-zoom-item"
            onClick={() => {
              setZoomScale(stepZoom(latest.current.scale, 1));
              setZoomMenuOpen(false);
            }}
          >
            <span>Zoom in</span>
            <kbd>⌘ +</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-zoom-item"
            onClick={() => {
              setZoomScale(stepZoom(latest.current.scale, -1));
              setZoomMenuOpen(false);
            }}
          >
            <span>Zoom out</span>
            <kbd>⌘ -</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-zoom-item"
            onClick={() => {
              onFitAll();
              setZoomMenuOpen(false);
            }}
          >
            <span>Zoom to fit</span>
            <kbd>⇧ 1</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-zoom-item"
            onClick={() => {
              (onZoomSelection ?? onFitAll)();
              setZoomMenuOpen(false);
            }}
          >
            <span>Zoom to selection</span>
            <kbd>⇧ 2</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-zoom-item"
            onClick={() => {
              setZoomScale(0.5);
              setZoomMenuOpen(false);
            }}
          >
            <span>Zoom to 50%</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-zoom-item"
            onClick={() => {
              setZoomScale(1);
              setZoomMenuOpen(false);
            }}
          >
            <span>Zoom to 100%</span>
            <kbd>⌘ 0</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-zoom-item"
            onClick={() => {
              setZoomScale(2);
              setZoomMenuOpen(false);
            }}
          >
            <span>Zoom to 200%</span>
          </button>
          {menuExtras?.(() => setZoomMenuOpen(false))}
        </div>
      )}
      <button
        type="button"
        className="canvas-step"
        aria-label="Zoom out"
        onClick={() => setZoomScale(stepZoom(latest.current.scale, -1))}
      >
        −
      </button>
      <button
        type="button"
        className={zoomMenuOpen ? "canvas-percent active" : "canvas-percent"}
        aria-label="Zoom menu"
        aria-expanded={zoomMenuOpen}
        onClick={() => setZoomMenuOpen((open) => !open)}
      >
        <span ref={label}>{Math.round(INITIAL_VIEW.scale * 100)}%</span>
      </button>
      <button
        type="button"
        className="canvas-step"
        aria-label="Zoom in"
        onClick={() => setZoomScale(stepZoom(latest.current.scale, 1))}
      >
        +
      </button>
    </div>
  );

  const board = (
    <div
      ref={root}
      className={spacePanning ? "canvas space-panning" : "canvas"}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={() => {
        const light = spotlight.current;
        if (light) {
          light.style.setProperty("--mx", "-999px");
          light.style.setProperty("--my", "-999px");
        }
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div ref={spotlight} className="canvas-dot-spotlight" aria-hidden="true" />
      {renderBackdrop?.({ latest, subscribe: subscribeCamera })}
      <div ref={world} className="canvas-world">
        {children}
      </div>
      {renderOverlay && (
        <div className="canvas-chrome">{renderOverlay({ latest, subscribe: subscribeCamera })}</div>
      )}
      {SHOW_FPS && <span ref={fps} className="fps-hud" aria-hidden="true" />}
      {showFps && <CanvasDebug latest={latest} />}
      {overlay}
      {zoomControl}
    </div>
  );

  if (!renderBottom) return board;

  return (
    <div className="design-stage-col">
      {board}
      {renderBottom()}
    </div>
  );
});
