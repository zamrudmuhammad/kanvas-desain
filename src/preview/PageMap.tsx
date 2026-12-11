import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Thumb } from "./pageThumbs";

interface PageMapProps {
  /** The page's frame: what it shows now is the window on the map. */
  frame: HTMLIFrameElement | null;
  /** Changes when the frame has loaded a page (its document is new). */
  loaded: number;
  thumb: Thumb | undefined;
  /** The element the map may use the height of. */
  stage: HTMLElement | null;
}

const MAP_WIDTH = 104;

interface Metrics {
  /** The whole page, and how much of it the frame shows, scrolled how far, in the page's own pixels. */
  total: number;
  shown: number;
  top: number;
  width: number;
}

const read = (frame: HTMLIFrameElement | null): Metrics | null => {
  const root = frame?.contentDocument?.scrollingElement;
  if (!root) return null;
  return { total: root.scrollHeight, shown: root.clientHeight, top: root.scrollTop, width: root.clientWidth };
};

/**
 * A picture of the whole page beside the device, with a window on the part the screen shows now. Pressing or dragging on it
 * scrolls the page there: a quick way to reach a section of a long page.
 */
export function PageMap({ frame, loaded, thumb, stage }: PageMapProps) {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [room, setRoom] = useState(0);
  const map = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!stage) return;
    const measure = () => setRoom(stage.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);

  useEffect(() => {
    setMetrics(read(frame));
    const doc = frame?.contentDocument;
    const win = frame?.contentWindow;
    if (!doc || !win) return;
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setMetrics(read(frame)));
    };
    win.addEventListener("scroll", update, { passive: true });
    win.addEventListener("resize", update);
    // The page grows as it loads pictures and fonts.
    const observer = new ResizeObserver(update);
    observer.observe(doc.documentElement);
    if (doc.body) observer.observe(doc.body);
    return () => {
      cancelAnimationFrame(raf);
      win.removeEventListener("scroll", update);
      win.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, [frame, loaded]);

  if (!metrics || metrics.total <= metrics.shown + 4 || metrics.width === 0) return null;

  const ratio = metrics.total / metrics.width;
  const height = Math.max(80, Math.min(room - 48, MAP_WIDTH * ratio));
  const width = Math.max(28, Math.min(MAP_WIDTH, height / ratio));
  const windowTop = (metrics.top / metrics.total) * height;
  const windowHeight = Math.max(8, (metrics.shown / metrics.total) * height);

  const goTo = (clientY: number) => {
    const root = frame?.contentDocument?.scrollingElement;
    const box = map.current?.getBoundingClientRect();
    if (!root || !box) return;
    const at = ((clientY - box.top) / box.height) * root.scrollHeight - root.clientHeight / 2;
    root.scrollTop = Math.max(0, Math.min(root.scrollHeight - root.clientHeight, at));
  };

  return (
    <div
      ref={map}
      className="page-map"
      style={{ width, height }}
      aria-label="Peta halaman"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        goTo(event.clientY);
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) goTo(event.clientY);
      }}
    >
      {thumb && <img src={thumb.url} alt="" draggable={false} />}
      <span className="pm-dim" style={{ top: 0, height: windowTop }} />
      <span className="pm-dim" style={{ top: windowTop + windowHeight, bottom: 0 }} />
      <span className="pm-window" style={{ top: windowTop, height: windowHeight }} />
    </div>
  );
}
