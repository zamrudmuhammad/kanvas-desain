import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, type PointerEvent, type ReactNode } from "react";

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
}

const MIN_SCALE = 0.1;
const MAX_SCALE = 3;
const INITIAL_VIEW: View = { x: 96, y: 72, scale: 0.6 };
const MOVING_MS = 180;
const FOCUS_MS = 260;
const TOP_PAD = 56;
const BOTTOM_PAD = 120;
const RIGHT_PAD = 24;
const SHOW_FPS = import.meta.env.DEV;

function clamp(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

interface CanvasProps {
  children: ReactNode;
  /** Width the chat column covers on the left of the canvas. Focus and fit keep frames clear of it. */
  leftInset: number;
  onFitAll: () => void;
}

/**
 * Infinite canvas: wheel pans, Ctrl/⌘ + wheel zooms toward the cursor, and dragging empty space
 * (or the middle button) pans. The world carries the zoom as a transform, so every frame, iframe
 * included, is scaled as a whole and keeps its layout size.
 *
 * Input only updates `latest`; paint writes the DOM directly, so pan and zoom never render React.
 */
export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas(
  { children, leftInset, onFitAll },
  ref,
) {
  const root = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const fps = useRef<HTMLSpanElement>(null);
  const latest = useRef<View>(INITIAL_VIEW);
  const frame = useRef<number | null>(null);
  const moving = useRef<number | null>(null);
  const tween = useRef<number | null>(null);
  const drag = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);

  const paint = useCallback(() => {
    frame.current = null;
    const view = latest.current;
    const element = world.current;
    if (element) {
      element.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
      element.style.setProperty("--s", String(view.scale));
      element.style.setProperty("--inv", String(1 / view.scale));
    }
    if (label.current) label.current.textContent = `${Math.round(view.scale * 100)}%`;
    if (slider.current) slider.current.value = String(Math.round(view.scale * 100));
  }, []);

  const commit = useCallback(() => {
    if (frame.current === null) frame.current = requestAnimationFrame(paint);
  }, [paint]);

  // Keeps the world on its own compositing layer while panning. Released once input settles.
  const markMoving = useCallback(() => {
    const element = root.current;
    if (!element) return;
    element.classList.add("moving");
    if (moving.current !== null) window.clearTimeout(moving.current);
    moving.current = window.setTimeout(() => {
      element.classList.remove("moving");
      moving.current = null;
    }, MOVING_MS);
  }, []);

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
        tween.current = t < 1 ? requestAnimationFrame(step) : null;
      };
      tween.current = requestAnimationFrame(step);
    },
    [commit, stopTween],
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
      commit();
    },
    [commit],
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
        const availW = box.width - leftInset - RIGHT_PAD;
        const availH = box.height - TOP_PAD - BOTTOM_PAD;
        const scale = clamp(Math.min(1, availW / rect.width, availH / rect.height));
        animateTo({
          scale,
          x: leftInset + availW / 2 - (rect.x + rect.width / 2) * scale,
          y: TOP_PAD + availH / 2 - (rect.y + rect.height / 2) * scale,
        });
      },
    }),
    [animateTo, leftInset],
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
      event.preventDefault();
      stopTween();
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect();
        const factor = Math.exp(-event.deltaY * 0.0015);
        zoomAt(event.clientX - rect.left, event.clientY - rect.top, latest.current.scale * factor);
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
    const onEmpty = !(event.target as HTMLElement).closest(".artboard, .chat, .canvas-zoom");
    if (!(event.button === 1 || (event.button === 0 && onEmpty))) return;
    event.preventDefault();
    stopTween();
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      originX: latest.current.x,
      originY: latest.current.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.classList.add("panning");
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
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
    drag.current = null;
    event.currentTarget.classList.remove("panning");
  };

  return (
    <div
      ref={root}
      className="canvas"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div ref={world} className="canvas-world">
        {children}
      </div>
      {SHOW_FPS && <span ref={fps} className="fps-hud" aria-hidden="true" />}
      <div className="canvas-zoom" role="group" aria-label="Zoom kanvas">
        <button type="button" className="canvas-fit" onClick={onFitAll}>
          Semua
        </button>
        <button
          type="button"
          className="canvas-step"
          aria-label="Perkecil"
          onClick={() => {
            stopTween();
            const { x, y } = center();
            zoomAt(x, y, latest.current.scale / 1.2);
          }}
        >
          −
        </button>
        <input
          ref={slider}
          type="range"
          className="zoom-slider"
          min={10}
          max={300}
          defaultValue={Math.round(INITIAL_VIEW.scale * 100)}
          aria-label="Zoom kanvas"
          onChange={(event) => {
            stopTween();
            const { x, y } = center();
            zoomAt(x, y, Number(event.target.value) / 100);
          }}
        />
        <button
          type="button"
          className="canvas-step"
          aria-label="Perbesar"
          onClick={() => {
            stopTween();
            const { x, y } = center();
            zoomAt(x, y, latest.current.scale * 1.2);
          }}
        >
          +
        </button>
        <button
          type="button"
          className="canvas-percent"
          aria-label="Ukuran 100 persen"
          onClick={() => {
            stopTween();
            const { x, y } = center();
            zoomAt(x, y, 1);
          }}
        >
          <span ref={label}>{Math.round(INITIAL_VIEW.scale * 100)}%</span>
        </button>
      </div>
    </div>
  );
});
