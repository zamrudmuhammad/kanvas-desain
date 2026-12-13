import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { canFollow, followTransform, OVERSCAN, SETTLE_MS } from "../preview/overscan";
import { MOVE_EVENT } from "../preview/DesignPages";
import type { PageCamera } from "../preview/pageEngine";

export interface View {
  x: number;
  y: number;
  scale: number;
}

/**
 * A layer over the canvas that moves with the camera the way the page labels and frames do: moved as one piece while the
 * camera pans (a CSS transform, nothing redrawn), and drawn again, in screen pixels, once it has been still, on a zoom, or
 * when it has gone past its margin. `draw` gets the camera and how far beyond the screen things are still worth drawing.
 */
export function useCameraLayer<T extends HTMLElement | SVGSVGElement>(
  camera: PageCamera,
  draw: (view: View, room: { x: number; y: number }, size: { width: number; height: number }) => void,
  listenPageMove = false,
): RefObject<T | null> {
  const box = useRef<T>(null);
  const size = useRef({ width: 0, height: 0 });
  const drawn = useRef<View | null>(null);
  const timer = useRef(0);
  const latest = useRef(draw);
  latest.current = draw;

  const place = useCallback(() => {
    const layer = box.current;
    if (!layer) return;
    const view = camera.latest.current;
    drawn.current = { x: view.x, y: view.y, scale: view.scale };
    layer.style.transform = "";
    latest.current(view, { x: size.current.width * OVERSCAN, y: size.current.height * OVERSCAN }, size.current);
  }, [camera]);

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
    const off = camera.subscribe((view) => {
      const { width, height } = size.current;
      if (!canFollow(view, drawn.current, width * OVERSCAN, height * OVERSCAN)) {
        place();
        return;
      }
      layer.style.transform = followTransform(view, drawn.current as View);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(place, SETTLE_MS);
    });
    if (listenPageMove) window.addEventListener(MOVE_EVENT, place);
    return () => {
      observer.disconnect();
      off();
      window.clearTimeout(timer.current);
      if (listenPageMove) window.removeEventListener(MOVE_EVENT, place);
    };
  }, [camera, place, listenPageMove]);

  // After every render, so what changed (a selection, a moved page) is drawn.
  useLayoutEffect(() => {
    place();
  });
  return box;
}
