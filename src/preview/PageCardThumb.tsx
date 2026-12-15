import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../icons";
import { useInlinedHtml } from "./assetInline";
import { prepareFrameHtml } from "./motion";
import type { Thumb } from "./pageThumbs";

interface PageCardThumbProps {
  html?: string;
  thumb?: Thumb;
  width: number;
  height: number;
  /** Current zoom card width in px; used to sync iframe scale before paint without 1-frame jitter. */
  cardW?: number;
  /** When true, mounts a crisp scaled iframe while the card is near the viewport. */
  liveHtml: boolean;
  /** True when the user clicked this card to preview its live animations/interactions in place. */
  interactive?: boolean;
}

const PAUSE_STYLE = `<style data-ws-pause>*,*::before,*::after{animation:none!important;transition:none!important;}</style>`;

/**
 * A scrollable box inside the page (a sideways chip row, an `overflow: auto` main) makes WebKit draw the whole page as its own layer
 * at 1x and then stretch that picture to the card's zoom, so the card's text goes blurry. A still card never scrolls, so its
 * scrollable boxes become `hidden`: the same clipping, drawn sharp at any zoom. Runs again after load for styles added by scripts
 * (such as the Tailwind CDN).
 */
const STILL_SCROLL_SCRIPT = `<script data-ws-still>(function(){function f(){var a=document.querySelectorAll("*");for(var i=0;i<a.length;i++){var c=getComputedStyle(a[i]);if(c.overflowX==="auto"||c.overflowX==="scroll")a[i].style.setProperty("overflow-x","hidden","important");if(c.overflowY==="auto"||c.overflowY==="scroll")a[i].style.setProperty("overflow-y","hidden","important");}}document.addEventListener("DOMContentLoaded",f);addEventListener("load",function(){f();setTimeout(f,300);setTimeout(f,1200);});})();</script>`;

/**
 * The live card's page keeps its scrolling, but only while the pointer is over the card: at rest its scrollable boxes are frozen to
 * `hidden` like a still card's (see `STILL_SCROLL_SCRIPT`), so it is sharp; on hover they scroll again (and may be soft meanwhile).
 */
function setPageScrollable(doc: Document | null | undefined, scrollable: boolean): void {
  if (!doc?.body) return;
  const win = doc.defaultView;
  if (!win) return;
  if (scrollable) {
    doc.querySelectorAll<HTMLElement>("[data-ws-frozen]").forEach((el) => {
      const [x, y] = (el.dataset.wsFrozen ?? "|").split("|");
      if (x !== undefined) el.style.setProperty("overflow-x", x);
      if (y !== undefined) el.style.setProperty("overflow-y", y);
      delete el.dataset.wsFrozen;
    });
    return;
  }
  doc.querySelectorAll<HTMLElement>("body, body *").forEach((el) => {
    if (el.dataset.wsFrozen !== undefined) return;
    const cs = win.getComputedStyle(el);
    const sx = cs.overflowX === "auto" || cs.overflowX === "scroll";
    const sy = cs.overflowY === "auto" || cs.overflowY === "scroll";
    if (!sx && !sy) return;
    el.dataset.wsFrozen = `${el.style.getPropertyValue("overflow-x")}|${el.style.getPropertyValue("overflow-y")}`;
    if (sx) el.style.setProperty("overflow-x", "hidden", "important");
    if (sy) el.style.setProperty("overflow-y", "hidden", "important");
  });
}

export function PageCardThumb({ html, thumb, width, height, cardW, liveHtml, interactive = false }: PageCardThumbProps) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [mountedOnce, setMountedOnce] = useState(false);
  const [boxWidth, setBoxWidth] = useState(0);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (el && el.clientWidth > 0 && el.clientWidth !== boxWidth) {
      setBoxWidth(el.clientWidth);
    }
  }, [cardW, boxWidth]);

  useEffect(() => {
    if (!liveHtml) {
      setMountedOnce(false);
      return;
    }
    const el = boxRef.current;
    if (!el) return;
    const updateSize = () => {
      if (el.clientWidth > 0) setBoxWidth(el.clientWidth);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setMountedOnce(true);
          io.disconnect();
        }
      },
      { rootMargin: "480px" },
    );
    io.observe(el);
    return () => {
      ro.disconnect();
      io.disconnect();
    };
  }, [liveHtml]);

  const shouldMount = liveHtml && mountedOnce && html !== undefined;
  const inlined = useInlinedHtml(shouldMount ? html : undefined);
  const srcDoc = useMemo(() => {
    if (!inlined) return undefined;
    const prepared = prepareFrameHtml(inlined);
    return interactive ? prepared : `${prepared}${PAUSE_STYLE}${STILL_SCROLL_SCRIPT}`;
  }, [inlined, interactive]);

  const scale = boxWidth > 0 && width > 0 ? boxWidth / width : 0;
  const mode = interactive ? "live" : "paused";
  const hoverRef = useRef(false);

  /**
   * Switching between the still and the live page loads a new frame, which is blank white until its page is in. The frame that was
   * showing stays on screen (same key, same srcDoc, so it is not reloaded) until the new one has loaded, then it goes.
   */
  const [shown, setShown] = useState<{ mode: string; srcDoc: string } | null>(null);
  const [previous, setPrevious] = useState<{ mode: string; srcDoc: string } | null>(null);
  const [lastMode, setLastMode] = useState(mode);
  if (lastMode !== mode) {
    setLastMode(mode);
    setPrevious(shown && shown.mode !== mode ? shown : null);
  }

  return (
    <span
      ref={boxRef}
      className="ws-page-thumb"
      style={{ aspectRatio: `${width} / ${height}` }}
      onPointerEnter={() => {
        hoverRef.current = true;
        if (interactive) setPageScrollable(iframeRef.current?.contentDocument, true);
      }}
      onPointerLeave={() => {
        hoverRef.current = false;
        if (interactive) setPageScrollable(iframeRef.current?.contentDocument, false);
      }}
    >
      {thumb ? (
        <img src={thumb.url} alt="" draggable={false} />
      ) : (
        <span className="ws-page-thumb-empty">
          <Icon name="code" size={18} />
        </span>
      )}
      {shouldMount && previous && scale > 0 && (
        <iframe
          key={previous.mode}
          className="ws-page-thumb-iframe"
          srcDoc={previous.srcDoc}
          sandbox="allow-scripts allow-same-origin"
          tabIndex={-1}
          aria-hidden="true"
          style={{ width, height, transform: `scale(${scale})` }}
        />
      )}
      {shouldMount && srcDoc && scale > 0 && (
        <iframe
          ref={iframeRef}
          key={mode}
          className={interactive ? "ws-page-thumb-iframe interactive" : "ws-page-thumb-iframe"}
          srcDoc={srcDoc}
          sandbox="allow-scripts allow-same-origin"
          tabIndex={-1}
          aria-hidden="true"
          onLoad={() => {
            setShown({ mode, srcDoc });
            setPrevious(null);
            if (!interactive) return;
            try {
              const doc = iframeRef.current?.contentDocument;
              if (!doc) return;
              // Frozen at rest (sharp); again after styles that scripts such as the Tailwind CDN add a moment later.
              const freeze = () => {
                if (!hoverRef.current) setPageScrollable(iframeRef.current?.contentDocument, false);
              };
              freeze();
              window.setTimeout(freeze, 300);
              window.setTimeout(freeze, 1200);
              // Keep clicks inside the card for feedback/animations without navigating away.
              doc.addEventListener(
                "click",
                (event) => {
                  const link = (event.target as Element | null)?.closest("a[href]");
                  if (link) event.preventDefault();
                },
                true,
              );
              // Forward pinch / Cmd+wheel zoom gestures from inside the active iframe to the parent Pages container.
              doc.addEventListener(
                "wheel",
                (event) => {
                  if (!(event.ctrlKey || event.metaKey)) return;
                  event.preventDefault();
                  const rect = iframeRef.current?.getBoundingClientRect();
                  const curScale = scale || 1;
                  boxRef.current?.dispatchEvent(
                    new WheelEvent("wheel", {
                      deltaX: event.deltaX,
                      deltaY: event.deltaY,
                      deltaZ: event.deltaZ,
                      deltaMode: event.deltaMode,
                      clientX: rect ? rect.left + event.clientX * curScale : 0,
                      clientY: rect ? rect.top + event.clientY * curScale : 0,
                      ctrlKey: event.ctrlKey,
                      metaKey: event.metaKey,
                      shiftKey: event.shiftKey,
                      altKey: event.altKey,
                      bubbles: true,
                      cancelable: true,
                    }),
                  );
                },
                { passive: false },
              );
            } catch {
              // ignore cross-origin access
            }
          }}
          style={{
            width,
            height,
            transform: `scale(${scale})`,
            visibility: previous ? "hidden" : undefined,
          }}
        />
      )}
    </span>
  );
}
