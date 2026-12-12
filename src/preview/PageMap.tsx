import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { thumbUrl } from "./pageThumbs";

interface PageMapProps {
  /** The page's frame: what it shows now is the window on the map. */
  frame: HTMLIFrameElement | null;
  /** Changes when the frame has loaded a page (its document is new). */
  loaded: number;
  /** The page's html and a name for it: the map photographs it at the size the device shows it. */
  html: string | undefined;
  pageKey: string;
  /** The element the map may use the height of. */
  stage: HTMLElement | null;
  /** The device's own height: the map is never taller than it. */
  deviceHeight: number;
}

const MAP_WIDTH = 104;
const mapPictureCache = new Map<string, { url: string; total: number; width: number; html: string }>();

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
export function PageMap({ frame, loaded, html, pageKey, stage, deviceHeight }: PageMapProps) {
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

  const width = metrics?.width ?? 0;
  // Rounded, and made after the page has stopped growing, so a page still loading pictures is not photographed again and again.
  const total = Math.round((metrics?.total ?? 0) / 16) * 16;
  const [picture, setPicture] = useState<{ url: string; total: number; width: number } | null>(null);
  useEffect(() => {
    if (html === undefined || width === 0 || total === 0) return;
    const cacheKey = `${pageKey}:${width}`;
    const cached = mapPictureCache.get(cacheKey);
    if (cached && cached.html === html) {
      setPicture({ url: cached.url, total: cached.total, width: cached.width });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      thumbUrl({ key: `map:${pageKey}`, html, width, height: total })
        .then((url) => {
          if (!cancelled && url) {
            mapPictureCache.set(cacheKey, { url, total, width, html });
            setPicture({ url, total, width });
          }
        })
        .catch(() => {});
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [html, pageKey, width, total]);

  if (!metrics || metrics.total <= metrics.shown + 4 || metrics.width === 0) return null;

  const ratio = metrics.total / metrics.width;
  // About half again shorter than the device (which itself gives way on a short window): a glance, not a second screen.
  const limit = Math.max(80, Math.min(room - 24, deviceHeight) * 0.6);
  const height = Math.min(limit, MAP_WIDTH * ratio);
  const mapWidth = Math.max(28, Math.min(MAP_WIDTH, height / ratio));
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
      style={{ width: mapWidth, height }}
      aria-label="Page map"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        goTo(event.clientY);
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) goTo(event.clientY);
      }}
    >
      {/* Only a picture of this very page at this size fits the map: otherwise it would be squeezed. */}
      {picture && picture.width === width && Math.abs(picture.total - total) < 32 && <img src={picture.url} alt="" draggable={false} />}
      <span className="pm-dim" style={{ top: 0, height: windowTop }} />
      <span className="pm-dim" style={{ top: windowTop + windowHeight, bottom: 0 }} />
      <span className="pm-window" style={{ top: windowTop, height: windowHeight }} />
    </div>
  );
}
