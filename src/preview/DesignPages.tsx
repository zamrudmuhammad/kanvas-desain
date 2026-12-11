import { useEffect, useLayoutEffect, useRef, type CSSProperties, type PointerEvent } from "react";
import { Icon } from "../icons";
import { MOTION_ATTR, prepareFrameHtml, setFrameMotionPaused } from "./motion";
import type { DesignBox, PlacedFrame } from "./frames";

const MIN_SIZE = 160;

/**
 * WebKit paints an iframe once at screen resolution and the canvas stretches that bitmap, so pages go soft when zoomed in.
 * The usual fix is to draw bigger and scale down: the iframe is `density` times larger, the page zooms its root by the same
 * factor so its layout does not change, and a counter-scale brings it back to the frame size. It is always on: the canvas
 * measured the same smoothness at 1x and 2x, and switching between them reloaded every page.
 */
const DENSITY = 2;
const densityStyle = (): CSSProperties => ({
  flex: "none",
  width: `calc(var(--fw) * ${DENSITY})`,
  height: `calc(var(--fh) * ${DENSITY})`,
  transform: `scale(${1 / DENSITY})`,
  transformOrigin: "0 0",
  pointerEvents: "none",
});

/** Fired while a frame is dragged or resized, so the screen-space labels follow it. */
const MOVE_EVENT = "design-page-move";

interface Camera {
  latest: { current: { x: number; y: number; scale: number } };
  subscribe: (listener: (view: { x: number; y: number; scale: number }) => void) => () => void;
}

interface DesignPageChromeProps {
  items: PlacedFrame[];
  selectedKey: string | null;
  camera: Camera;
}

/**
 * Labels and the selection ring of the pages. They live above the canvas, in screen pixels, instead of inside the scaled
 * world: WebKit stretches the world as a bitmap once a page makes it a GPU layer, which blurred them when zoomed in.
 */
export function DesignPageChrome({ items, selectedKey, camera }: DesignPageChromeProps) {
  const box = useRef<HTMLDivElement>(null);
  const size = useRef({ width: 0, height: 0 });
  // Frame elements and the last values written to each label, so a pan only writes the transform.
  const cache = useRef(new Map<string, { frame: HTMLElement | null; w: number; h: number; zoom: number }>());

  const place = () => {
    const layer = box.current;
    if (!layer) return;
    const view = camera.latest.current;
    const world = document.querySelector(".canvas-world");
    layer.querySelectorAll<HTMLElement>("[data-chrome]").forEach((chrome) => {
      const key = chrome.dataset.chrome ?? "";
      let entry = cache.current.get(key);
      if (!entry) {
        entry = { frame: null, w: -1, h: -1, zoom: -1 };
        cache.current.set(key, entry);
      }
      if (!entry.frame || !entry.frame.isConnected) {
        entry.frame = world?.querySelector<HTMLElement>(`.design-page[data-key="${CSS.escape(key)}"]`) ?? null;
      }
      const frame = entry.frame;
      if (!frame) {
        chrome.style.display = "none";
        return;
      }
      const num = (name: string) => parseFloat(frame.style.getPropertyValue(name)) || 0;
      const x = Math.round(view.x + num("--fx") * view.scale);
      const y = Math.round(view.y + num("--fy") * view.scale);
      const w = Math.round(num("--fw") * view.scale);
      const h = Math.round(num("--fh") * view.scale);
      const visible = x < size.current.width && y < size.current.height && x + w > 0 && y + h > -40;
      chrome.style.display = visible ? "" : "none";
      if (!visible) return;
      chrome.style.transform = `translate(${x}px, ${y}px)`;
      if (w !== entry.w || h !== entry.h || view.scale !== entry.zoom) {
        entry.w = w;
        entry.h = h;
        entry.zoom = view.scale;
        chrome.style.setProperty("--cw", `${w}px`);
        chrome.style.setProperty("--ch", `${h}px`);
        chrome.style.setProperty("--zs", String(view.scale));
      }
    });
  };

  useEffect(() => {
    const layer = box.current;
    if (!layer) return;
    const measure = () => {
      size.current = { width: layer.clientWidth, height: layer.clientHeight };
      place();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(layer);
    const off = camera.subscribe(place);
    window.addEventListener(MOVE_EVENT, place);
    return () => {
      observer.disconnect();
      off();
      window.removeEventListener(MOVE_EVENT, place);
    };
    // `place` only reads refs and the camera, so it is safe to bind once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera]);
  useLayoutEffect(() => {
    cache.current.clear();
    place();
  });

  return (
    <div ref={box} className="dp-chrome-layer">
      {items.map((item) => {
        const selected = item.key === selectedKey;
        return (
          <div key={item.key} data-chrome={item.key} className={selected ? "dp-chrome selected" : "dp-chrome"}>
            <div className="dp-edge" />
            <div className="dp-label">
              <Icon name="file" size={14} />
              <span className="dp-name">{item.page}</span>
              {selected && (
                <span className="dp-dims">
                  {Math.round(item.width)}×{Math.round(item.height)}
                </span>
              )}
            </div>
            {selected && <div className="dp-ring" />}
            {selected && <div className="dp-corner" />}
          </div>
        );
      })}
    </div>
  );
}

interface DesignPagesProps {
  items: PlacedFrame[];
  htmls: Record<string, string>;
  selectedKey: string | null;
  /** True while Space is held: the canvas pans instead of the frame moving. */
  panning: boolean;
  onSelect: (key: string) => void;
  onBox: (key: string, box: DesignBox) => void;
}

/**
 * HTML pages on the Design canvas. They are paused (no animation or video), can be dragged to move, and resized from the
 * bottom edge or the bottom-right corner. Live URLs and dev servers are not shown here: they only live in Live Web.
 */
export function DesignPages({ items, htmls, selectedKey, panning, onSelect, onBox }: DesignPagesProps) {
  return (
    <>
      {items.map((item) => (
        <DesignPage
          key={item.key}
          item={item}
          html={item.page === undefined ? undefined : htmls[item.page]}
          selected={item.key === selectedKey}
          panning={panning}
          onSelect={onSelect}
          onBox={onBox}
        />
      ))}
    </>
  );
}

interface DesignPageProps {
  item: PlacedFrame;
  html: string | undefined;
  selected: boolean;
  panning: boolean;
  onSelect: (key: string) => void;
  onBox: (key: string, box: DesignBox) => void;
}

type Gesture = "move" | "bottom" | "corner";

function DesignPage({ item, html, selected, panning, onSelect, onBox }: DesignPageProps) {
  const root = useRef<HTMLDivElement>(null);
  const begin = (event: PointerEvent<HTMLElement>, gesture: Gesture) => {
    const el = root.current;
    if (event.button !== 0 || panning || !el) return;
    event.stopPropagation();
    event.preventDefault();
    onSelect(item.key);

    const world = el.parentElement;
    const scale = Number(world && getComputedStyle(world).getPropertyValue("--s")) || 1;
    const start = { x: event.clientX, y: event.clientY, box: { x: item.x, y: item.y, w: item.width, h: item.height } };
    const next = { ...start.box };
    let moved = false;

    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);

    const onMove = (e: globalThis.PointerEvent) => {
      if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 3) return;
      moved = true;
      const dx = (e.clientX - start.x) / scale;
      const dy = (e.clientY - start.y) / scale;
      if (gesture === "move") {
        next.x = start.box.x + dx;
        next.y = start.box.y + dy;
        el.style.setProperty("--fx", `${next.x}px`);
        el.style.setProperty("--fy", `${next.y}px`);
        window.dispatchEvent(new Event(MOVE_EVENT));
        return;
      }
      if (gesture === "corner") {
        next.w = Math.max(MIN_SIZE, start.box.w + dx);
        el.style.setProperty("--fw", `${next.w}px`);
      }
      next.h = Math.max(MIN_SIZE, start.box.h + dy);
      el.style.setProperty("--fh", `${next.h}px`);
      window.dispatchEvent(new Event(MOVE_EVENT));
    };

    const end = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
      if (!moved) return;
      if (gesture === "move") onBox(item.key, { x: Math.round(next.x), y: Math.round(next.y) });
      else if (gesture === "corner") {
        onBox(item.key, { width: Math.round(next.w), height: Math.round(next.h) });
      } else onBox(item.key, { height: Math.round(next.h) });
    };

    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
  };

  const vars = {
    "--fx": `${item.x}px`,
    "--fy": `${item.y}px`,
    "--fw": `${item.width}px`,
    "--fh": `${item.height}px`,
  } as CSSProperties;

  const label = item.page ?? "";
  const pause = (event: { currentTarget: HTMLIFrameElement }) => setFrameMotionPaused(event.currentTarget, true);

  return (
    <div
      ref={root}
      data-key={item.key}
      className={selected ? "frame artboard design-page selected" : "frame artboard design-page"}
      style={vars}
      onPointerDown={(event) => begin(event, "move")}
    >
      <div className="artboard-frame frame-body">
        {html === undefined ? (
          <div className="empty">
            <h3>Halaman tidak bisa dibaca</h3>
          </div>
        ) : (
          <iframe
            {...{ [MOTION_ATTR]: "paused" }}
            title={`Pratinjau ${label}`}
            srcDoc={prepareFrameHtml(html, DENSITY)}
            sandbox="allow-scripts allow-same-origin"
            className="artboard-iframe"
            style={densityStyle()}
            tabIndex={-1}
            scrolling="no"
            onLoad={pause}
          />
        )}
      </div>
      {/* WebKit sends wheel events to an iframe even with pointer-events: none, so scrolling over a page would not pan the canvas. */}
      <div className="design-page-shield" />
      <div className="frame-resize bottom" onPointerDown={(event) => begin(event, "bottom")} />
      <div className="frame-resize corner" onPointerDown={(event) => begin(event, "corner")} />
    </div>
  );
}
