import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../icons";
import { useInlinedHtml } from "./assetInline";
import { prepareFrameHtml } from "./motion";
import type { Thumb } from "./pageThumbs";

interface PageCardThumbProps {
  html?: string;
  thumb?: Thumb;
  width: number;
  height: number;
  /** When true, mounts a crisp scaled iframe while the card is near the viewport. */
  liveHtml: boolean;
  /** True when the user clicked this card to preview its live animations/interactions in place. */
  interactive?: boolean;
}

const PAUSE_STYLE = `<style data-ws-pause>*,*::before,*::after{animation-play-state:paused!important;transition:none!important;}</style>`;

export function PageCardThumb({ html, thumb, width, height, liveHtml, interactive = false }: PageCardThumbProps) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [mountedOnce, setMountedOnce] = useState(false);
  const [boxWidth, setBoxWidth] = useState(0);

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
    return interactive ? prepared : `${prepared}${PAUSE_STYLE}`;
  }, [inlined, interactive]);

  const scale = boxWidth > 0 && width > 0 ? boxWidth / width : 0;

  return (
    <span ref={boxRef} className="ws-page-thumb" style={{ aspectRatio: `${width} / ${height}` }}>
      {thumb ? (
        <img src={thumb.url} alt="" draggable={false} />
      ) : (
        <span className="ws-page-thumb-empty">
          <Icon name="code" size={18} />
        </span>
      )}
      {shouldMount && srcDoc && scale > 0 && (
        <iframe
          ref={iframeRef}
          key={interactive ? "live" : "paused"}
          className={interactive ? "ws-page-thumb-iframe interactive" : "ws-page-thumb-iframe"}
          srcDoc={srcDoc}
          sandbox="allow-scripts allow-same-origin"
          tabIndex={-1}
          aria-hidden="true"
          onLoad={() => {
            if (!interactive) return;
            try {
              const doc = iframeRef.current?.contentDocument;
              if (!doc) return;
              // Keep clicks inside the card for feedback/animations without navigating away.
              doc.addEventListener(
                "click",
                (event) => {
                  const link = (event.target as Element | null)?.closest("a[href]");
                  if (link) event.preventDefault();
                },
                true,
              );
            } catch {
              // ignore cross-origin access
            }
          }}
          style={{
            width,
            height,
            transform: `scale(${scale})`,
          }}
        />
      )}
    </span>
  );
}
