import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent } from "react";
import { Icon } from "../icons";
import { PageEngine, type PageCamera, type PageSpec } from "./pageEngine";
import { PageStage } from "./pageStage";
import { canFollow, followTransform, OVERSCAN, SETTLE_MS } from "./overscan";
import { DESIGN_DEVICES, deviceOfWidth, FRAME_BAR, FRAME_PAD } from "./frames";
import { presetOfSize, SIZE_GROUPS, SIZE_PRESETS } from "../flow/presets";
import { SceneEngine, pageSignature } from "../scene/sceneEngine";
import { pagesMode, pageStatusOf, pageStatusVersion, subscribePageStatus } from "./paintTiming";
import type { PlacedFrame } from "./frames";

/** Fired while a frame is dragged or resized, so the screen-space labels follow it. */
const MOVE_EVENT = "design-page-move";


export { FRAME_PAD, FRAME_BAR };

interface DesignPageFramesProps {
  items: PlacedFrame[];
  selectedKey: string | null;
  camera: PageCamera;
}

/**
 * The window each page sits in: a rounded frame with a shadow and a bar above the page (back, forward, reload and the
 * page's name as its address). It is drawn below the page canvas, so it never covers a page, and it is laid out in world
 * pixels and scaled with the zoom, so it grows and shrinks with the design like the page does. It follows the camera the
 * way the labels do (moved as one layer on a pan, placed again on a zoom or past its margin).
 */
export function DesignPageFrames({ items, selectedKey, camera }: DesignPageFramesProps) {
  const box = useRef<HTMLDivElement>(null);
  const size = useRef({ width: 0, height: 0 });
  const placedFor = useRef<{ x: number; y: number; scale: number } | null>(null);
  const settleTimer = useRef(0);
  const sources = useRef(new Map<string, HTMLElement | null>());

  const place = () => {
    const layer = box.current;
    if (!layer) return;
    const view = camera.latest.current;
    placedFor.current = { x: view.x, y: view.y, scale: view.scale };
    layer.style.transform = "";
    const world = document.querySelector(".canvas-world");
    const roomX = size.current.width * OVERSCAN;
    const roomY = size.current.height * OVERSCAN;
    layer.querySelectorAll<HTMLElement>("[data-frame]").forEach((el) => {
      const key = el.dataset.frame ?? "";
      let source = sources.current.get(key) ?? null;
      if (!source || !source.isConnected) {
        source = world?.querySelector<HTMLElement>(`.design-page[data-key="${CSS.escape(key)}"]`) ?? null;
        sources.current.set(key, source);
      }
      if (!source) {
        el.style.display = "none";
        return;
      }
      const num = (name: string) => parseFloat(source.style.getPropertyValue(name)) || 0;
      const z = view.scale;
      const w = num("--fw");
      const h = num("--fh");
      const x = view.x + (num("--fx") - FRAME_PAD) * z;
      const y = view.y + (num("--fy") - FRAME_BAR - FRAME_PAD) * z;
      const sw = (w + FRAME_PAD * 2) * z;
      const sh = (h + FRAME_BAR + FRAME_PAD * 2) * z;
      const visible = x < size.current.width + roomX && y < size.current.height + roomY && x + sw > -roomX && y + sh > -roomY;
      el.style.display = visible ? "" : "none";
      if (!visible) return;
      el.style.width = `${w + FRAME_PAD * 2}px`;
      el.style.height = `${h + FRAME_BAR + FRAME_PAD * 2}px`;
      el.style.setProperty("--z", String(z));
      el.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
      // Too small to read: the bar's contents are not drawn.
      el.dataset.tiny = z < 0.16 ? "1" : "";
      // No room for both the address and the device button (a phone-wide frame): the address goes.
      el.dataset.narrow = w < 560 ? "1" : "";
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
    const onCamera = (view: { x: number; y: number; scale: number }) => {
      const { width, height } = size.current;
      if (!canFollow(view, placedFor.current, width * OVERSCAN, height * OVERSCAN)) {
        place();
        return;
      }
      layer.style.transform = followTransform(view, placedFor.current);
      window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(place, SETTLE_MS);
    };
    const off = camera.subscribe(onCamera);
    window.addEventListener(MOVE_EVENT, place);
    return () => {
      observer.disconnect();
      off();
      window.clearTimeout(settleTimer.current);
      window.removeEventListener(MOVE_EVENT, place);
    };
    // `place` only reads refs and the camera, so it is safe to bind once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera]);
  useLayoutEffect(() => {
    sources.current.clear();
    place();
  });

  return (
    <div ref={box} className="dp-frames-layer" aria-hidden="true">
      {items.map((item) => (
        <div key={item.key} data-frame={item.key} className={item.key === selectedKey ? "dp-frame selected" : "dp-frame"}>
          <div className="dp-frame-body" />
          <div className="dp-frame-bar">
            <span className="dp-frame-btn">
              <Icon name="chevronLeft" size={22} />
            </span>
            <span className="dp-frame-btn dp-frame-flip">
              <Icon name="chevronLeft" size={22} />
            </span>
            <span className="dp-frame-btn">
              <Icon name="refresh" size={20} />
            </span>
            <span className="dp-frame-path">/{item.page}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

interface DesignPageChromeProps {
  items: PlacedFrame[];
  selectedKey: string | null;
  camera: PageCamera;
  /** Picks the device (its width) of a page. */
  onWidth: (key: string, width: number) => void;
  /** Picks the exact size of a slide, a page, a post or an ad. */
  onSize: (key: string, size: { width: number; height: number }) => void;
  /** The page's new position, once a move ends. */
  onMove: (key: string, position: { x: number; y: number }) => void;
  onSelect: (key: string) => void;
  /** The page the pointer is over, and a way to say the pointer is over the page's handle (it counts as over the page). */
  hoverKey: string | null;
  onHover: (key: string | null) => void;
}

/**
 * Labels and the selection ring of the pages. They live above the canvas, in screen pixels, instead of inside the scaled
 * world: WebKit stretches the world as a bitmap once a page makes it a GPU layer, which blurred them when zoomed in.
 */
export function DesignPageChrome({ items, selectedKey, camera, onWidth, onSize, onMove, onSelect, hoverKey, onHover }: DesignPageChromeProps) {
  const [menuKey, setMenuKey] = useState<string | null>(null);
  /** The page being moved by its handle: its outline and handle stay while the pointer leaves it. */
  const [movingKey, setMovingKey] = useState<string | null>(null);
  // The device menu closes on a press anywhere outside it (and its button), on Escape, and when another page is picked.
  useEffect(() => {
    if (menuKey === null) return;
    const onPress = (event: globalThis.PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".dp-device-menu, .dp-device")) return;
      setMenuKey(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuKey(null);
    };
    // Capture: the canvas and the controls stop some presses from reaching the window in the bubbling phase.
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuKey]);
  useEffect(() => {
    setMenuKey((open) => (open !== null && open !== selectedKey ? null : open));
  }, [selectedKey]);
  // Re-render when a page starts or finishes loading, to show or hide its indicator.
  useSyncExternalStore(subscribePageStatus, pageStatusVersion);
  const box = useRef<HTMLDivElement>(null);
  const size = useRef({ width: 0, height: 0 });
  // Frame elements and the last values written to each label, so a pan only writes the transform.
  const cache = useRef(new Map<string, { frame: HTMLElement | null; w: number; h: number; zoom: number }>());

  // The camera the labels were placed for. A pan only moves the whole layer with one transform; they are placed again on a
  // zoom, when the pan goes past the margin, and a moment after it ends.
  const placedFor = useRef<{ x: number; y: number; scale: number } | null>(null);
  const settleTimer = useRef(0);

  const place = () => {
    const layer = box.current;
    if (!layer) return;
    const view = camera.latest.current;
    placedFor.current = { x: view.x, y: view.y, scale: view.scale };
    layer.style.transform = "";
    // Labels a little outside the screen are placed too, so a pan does not run out of them before they are placed again.
    const roomX = size.current.width * OVERSCAN;
    const roomY = size.current.height * OVERSCAN;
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
      const visible = x < size.current.width + roomX && y < size.current.height + roomY && x + w > -roomX && y + h > -40 - roomY;
      chrome.style.display = visible ? "" : "none";
      if (!visible) return;
      chrome.style.transform = `translate(${x}px, ${y}px)`;
      // The loading indicator sits in the middle of the part of the page that is on screen, not of the whole page.
      if (chrome.dataset.loading === "1") {
        const left = Math.max(x, 0);
        const right = Math.min(x + w, size.current.width);
        const top = Math.max(y, 0);
        const bottom = Math.min(y + h, size.current.height);
        chrome.style.setProperty("--lx", `${(left + right) / 2 - x}px`);
        chrome.style.setProperty("--ly", `${(top + bottom) / 2 - y}px`);
      }
      if (w !== entry.w || h !== entry.h || view.scale !== entry.zoom) {
        entry.w = w;
        entry.h = h;
        entry.zoom = view.scale;
        chrome.style.setProperty("--cw", `${w}px`);
        chrome.style.setProperty("--ch", `${h}px`);
        chrome.style.setProperty("--zs", String(view.scale));
        // So small that the bar's device button could not be pressed: it is not drawn.
        chrome.dataset.small = view.scale < 0.12 ? "1" : "";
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
    const onCamera = (view: { x: number; y: number; scale: number }) => {
      const { width, height } = size.current;
      if (!canFollow(view, placedFor.current, width * OVERSCAN, height * OVERSCAN)) {
        place();
        return;
      }
      layer.style.transform = followTransform(view, placedFor.current);
      window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(place, SETTLE_MS);
    };
    const off = camera.subscribe(onCamera);
    window.addEventListener(MOVE_EVENT, place);
    return () => {
      observer.disconnect();
      off();
      window.clearTimeout(settleTimer.current);
      window.removeEventListener(MOVE_EVENT, place);
    };
    // `place` only reads refs and the camera, so it is safe to bind once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera]);
  useLayoutEffect(() => {
    cache.current.clear();
    place();
  });

  /** Moves a page by its handle: the page follows the pointer, and its new position is kept when the pointer is let go. */
  const startMove = (event: PointerEvent<HTMLElement>, item: PlacedFrame) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    onSelect(item.key);
    setMovingKey(item.key);
    const element = document.querySelector<HTMLElement>(`.canvas-world .design-page[data-key="${CSS.escape(item.key)}"]`);
    if (!element) return;
    const scale = camera.latest.current.scale || 1;
    const start = { x: event.clientX, y: event.clientY, px: item.x, py: item.y };
    let next = { x: item.x, y: item.y };
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => {
      next = { x: start.px + (e.clientX - start.x) / scale, y: start.py + (e.clientY - start.y) / scale };
      element.style.setProperty("--fx", `${next.x}px`);
      element.style.setProperty("--fy", `${next.y}px`);
      window.dispatchEvent(new Event(MOVE_EVENT));
    };
    const end = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
      setMovingKey(null);
      if (next.x !== item.x || next.y !== item.y) onMove(item.key, { x: Math.round(next.x), y: Math.round(next.y) });
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
  };

  /** The device button and its menu: it lives in the frame's bar and nowhere else. */
  const deviceChip = (item: PlacedFrame) =>
    item.fixed ? (
      // A slide, a page, a post or an ad has an exact size: the menu lists the named ones, grouped, each with its size.
      <>
        <button
          type="button"
          className="dp-device"
          aria-haspopup="menu"
          aria-expanded={menuKey === item.key}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => setMenuKey(menuKey === item.key ? null : item.key)}
          title="Choose the size. It is also set by the page itself (kanvas:size)."
        >
          <span>{presetOfSize(item.width, item.height)?.label ?? "Custom"}</span>
          <span className="dp-device-px">
            {Math.round(item.width)}×{Math.round(item.height)}
          </span>
          <Icon name="chevronDown" size={16} />
        </button>
        {menuKey === item.key && (
          <div className="dp-device-menu dp-size-menu" role="menu" onPointerDown={(event) => event.stopPropagation()}>
            {SIZE_GROUPS.map((group) => (
              <div key={group.id} className="dp-size-group">
                <span className="dp-size-head">{group.label}</span>
                {SIZE_PRESETS.filter((preset) => preset.group === group.id).map((preset) => {
                  const on = preset.width === item.width && preset.height === item.height;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={on}
                      className={on ? "on" : undefined}
                      onClick={() => {
                        setMenuKey(null);
                        onSize(item.key, { width: preset.width, height: preset.height });
                      }}
                    >
                      <span>{preset.label}</span>
                      <span className="dp-device-px">
                        {preset.width}×{preset.height}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </>
    ) : (
    <>
      <button
        type="button"
        className="dp-device"
        aria-haspopup="menu"
        aria-expanded={menuKey === item.key}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setMenuKey(menuKey === item.key ? null : item.key)}
        title="Choose the device (width). The height follows the page's content."
      >
        <span>{deviceOfWidth(item.width).label}</span>
        <span className="dp-device-px">{Math.round(item.width)}</span>
        <Icon name="chevronDown" size={16} />
      </button>
      {menuKey === item.key && (
        <div className="dp-device-menu" role="menu" onPointerDown={(event) => event.stopPropagation()}>
          {DESIGN_DEVICES.map((device) => (
            <button
              key={device.id}
              type="button"
              role="menuitemradio"
              aria-checked={device.width === item.width}
              className={device.width === item.width ? "on" : undefined}
              onClick={() => {
                setMenuKey(null);
                onWidth(item.key, device.width);
              }}
            >
              <span>{device.label}</span>
              <span className="dp-device-px">{device.width}</span>
            </button>
          ))}
        </div>
      )}
    </>
    );

  return (
    <div ref={box} className="dp-chrome-layer">
      {items.map((item) => {
        const selected = item.key === selectedKey;
        const status = pageStatusOf(item.key);
        return (
          <div key={item.key} data-chrome={item.key} data-loading={status === "loading" ? "1" : undefined} className={selected ? "dp-chrome selected" : "dp-chrome"}>
            <div className="dp-edge" />
            {status === "loading" && (
              <div className="dp-loader" role="status" aria-label="Memuat halaman">
                <i />
                <i />
                <i />
                <i />
              </div>
            )}
            <div className="dp-label">
              <Icon name="file" size={14} />
              <span className="dp-name">{item.page}</span>
              {status === "detail" && (
                <span className="dp-busy" role="status" aria-label="Menyiapkan detail" title="Menyiapkan detail untuk zoom">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              )}
              {selected && <span className="dp-size">{Math.round(item.width)}×{Math.round(item.height)}</span>}
            </div>
            {selected && <div className="dp-bar-slot">{deviceChip(item)}</div>}
            {(hoverKey === item.key || movingKey === item.key) && (
              <>
                <div className="dp-hover" />
                <button
                  type="button"
                  className="dp-move"
                  aria-label="Move page"
                  title="Move page"
                  onPointerDown={(event) => startMove(event, item)}
                  onPointerEnter={() => onHover(item.key)}
                  onPointerLeave={() => onHover(null)}
                >
                  {/* Nine dots, three by three: the grip. */}
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    {[5, 12, 19].flatMap((cy) => [5, 12, 19].map((cx) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="2" />))}
                  </svg>
                </button>
              </>
            )}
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
  /** True while Space is held: the canvas pans instead of the press picking a page. */
  panning: boolean;
  onSelect: (key: string) => void;
  /** The page the pointer is over (its frame counts), or null. */
  onHover: (key: string | null) => void;
}

/**
 * HTML pages on the Design canvas. They are paused (no animation or video). A press on a page only picks it: moving it is
 * done with the handle at the corner of its frame (see DesignPageChrome), never by dragging the page itself. Live URLs and
 * dev servers are not shown here: they only live in Live Web.
 */
export function DesignPages({ items, htmls, selectedKey, panning, onSelect, onHover }: DesignPagesProps) {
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
          onHover={onHover}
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
  onHover: (key: string | null) => void;
}

function DesignPage({ item, html, selected, panning, onSelect, onHover }: DesignPageProps) {
  const root = useRef<HTMLDivElement>(null);
  const press = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || panning) return;
    event.stopPropagation();
    onSelect(item.key);
  };

  const vars = {
    "--fx": `${item.x}px`,
    "--fy": `${item.y}px`,
    "--fw": `${item.width}px`,
    "--fh": `${item.height}px`,
  } as CSSProperties;

  return (
    <div
      ref={root}
      data-key={item.key}
      className={selected ? "frame design-page selected" : "frame design-page"}
      style={vars}
      onPointerDown={press}
      onPointerEnter={() => onHover(item.key)}
      onPointerLeave={() => onHover(null)}
    >
      {/* The page itself is drawn by the page layer; this element is only its box, for pointer events and for the layout.
          Its frame (the bar above and the margin around) is part of it for pressing. */}
      <div className="design-page-hit" />
      {html === undefined && (
        <div className="design-page-empty">
          <h3>Halaman tidak bisa dibaca</h3>
        </div>
      )}
    </div>
  );
}

interface PageLayerProps {
  items: PlacedFrame[];
  htmls: Record<string, string>;
  camera: PageCamera;
}

type Decision = { sig: string; drawable: boolean };

/**
 * Draws the pages, as pictures or from their structure, never as live documents:
 * - a page is first read from its DOM and drawn in WebGL (scene mode: sharp at any zoom, nothing to photograph);
 * - a page that uses CSS the reader cannot reproduce faithfully is photographed by the native side instead (snapshot mode),
 *   so what the Design canvas shows always matches what the live page shows.
 * The two engines each own a canvas; the canvases are stacked.
 */
export function PageLayer({ items, htmls, camera }: PageLayerProps) {
  const mode = pagesMode();
  const canvas = useRef<HTMLCanvasElement>(null);
  const engines = useRef<{ snap: PageEngine | null; scene: SceneEngine | null }>({ snap: null, scene: null });
  const decisions = useRef(new Map<string, Decision>());
  const specs = useRef<PageSpec[]>([]);
  const latestCamera = useRef(camera);
  latestCamera.current = camera;

  // Sends each page to the engine that draws it.
  const apply = () => {
    const { snap, scene } = engines.current;
    const toScene: PageSpec[] = [];
    const toSnap: PageSpec[] = [];
    for (const spec of specs.current) {
      if (mode === "snapshot") toSnap.push(spec);
      else if (mode === "scene") toScene.push(spec);
      else {
        const decision = decisions.current.get(spec.key);
        const current = decision?.sig === pageSignature(spec);
        if (current && decision?.drawable) toScene.push(spec);
        else if (current) toSnap.push(spec);
        else {
          // Not decided for this version of the page yet: the scene engine decides, and a page that was photographed keeps
          // its photograph in the meantime.
          toScene.push(spec);
          if (decision && !decision.drawable) toSnap.push(spec);
        }
      }
    }
    scene?.setPages(toScene);
    snap?.setPages(toSnap);
    // With no pages at all the canvas is taken off screen: a full-screen layer less for the compositor to blend every frame.
    if (canvas.current) canvas.current.style.display = specs.current.length ? "" : "none";
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    // The canvas hands over a fresh camera object on every render; read whichever is current.
    const raw: PageCamera = {
      latest: { get current() { return latestCamera.current.latest.current; } },
      subscribe: (listener) => latestCamera.current.subscribe(listener),
    };
    let stageRef: PageStage | null = null;
    let offStage: (() => void) | null = null;
    let stopMoveListener: (() => void) | null = null;
    try {
      const element = canvas.current;
      if (!element) return;
      // One canvas for every page: the snapshot layer and the scene layer paint into it in turn.
      const stage = new PageStage(element, raw);
      stageRef = stage;
      // The engines see the camera the canvas was drawn for (a pan only moves the canvas), and still hear every step.
      const live: PageCamera = {
        latest: { get current() { return stage.view; } },
        subscribe: raw.subscribe,
      };
      // The one place that decides what to do with a camera step: move the canvas, or draw it again.
      offStage = raw.subscribe((view) => stage.onCamera(view));
      window.addEventListener("design-page-move", stage.draw);
      stopMoveListener = () => window.removeEventListener("design-page-move", stage.draw);
      if (mode !== "scene") engines.current.snap = new PageEngine(element, live, stage);
      if (mode !== "snapshot") {
        engines.current.scene = new SceneEngine(
          element,
          live,
          stage,
          (key, sig, drawable) => {
            const known = decisions.current.get(key);
            if (known && known.sig === sig && known.drawable === drawable) return;
            decisions.current.set(key, { sig, drawable });
            applyRef.current();
          },
          mode === "scene",
        );
      }
    } catch (error) {
      console.warn("Page layer unavailable:", error);
    }
    applyRef.current();
    return () => {
      offStage?.();
      stopMoveListener?.();
      stageRef?.dispose();
      engines.current.snap?.dispose();
      engines.current.scene?.dispose();
      engines.current = { snap: null, scene: null };
    };
    // The mode is read once per load (the debug panel reloads to change it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    specs.current = items.map((item) => ({
      key: item.key,
      html: item.page === undefined ? undefined : htmls[item.page],
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
    }));
    applyRef.current();
  }, [items, htmls]);

  return (
    <>
      <canvas ref={canvas} className="page-layer" aria-hidden="true" />
    </>
  );
}
