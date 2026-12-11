import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

export type DockH = "left" | "center" | "right";
export type DockV = "top" | "middle" | "bottom";
export interface DockSpot {
  h: DockH;
  v: DockV;
}

const KEY = "kanvas.composerDock";
const DEFAULT: DockSpot = { h: "center", v: "bottom" };

const load = (): DockSpot => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<DockSpot> | null;
    if (saved && ["left", "center", "right"].includes(saved.h ?? "") && ["top", "middle", "bottom"].includes(saved.v ?? "")) {
      return saved as DockSpot;
    }
  } catch {
    /* an unreadable value: the default */
  }
  return DEFAULT;
};

/** The eight places the composer snaps to: the four corners and the middle of each side. Where the pointer is in the area, thirds decide. */
function spotAt(x: number, y: number): DockSpot {
  const h: DockH = x < 1 / 3 ? "left" : x > 2 / 3 ? "right" : "center";
  let v: DockV = y < 1 / 3 ? "top" : y > 2 / 3 ? "bottom" : "middle";
  // The middle of the area is not a place: it goes to the nearer of top and bottom.
  if (h === "center" && v === "middle") v = y < 0.5 ? "top" : "bottom";
  return { h, v };
}

/**
 * Where the floating composer sits, and dragging it by a grip to another place: a ghost shows where it will land, and on release it
 * glides there. The place itself is plain CSS (`data-h`, `data-v`), so it follows the window; the glide is the old position
 * turned into a transform that eases to nothing.
 */
export function useComposerDock(floatRef: React.RefObject<HTMLDivElement | null>) {
  const [spot, setSpot] = useState<DockSpot>(load);
  const [ghost, setGhost] = useState<(DockSpot & { width: number; height: number }) | null>(null);
  const [dragging, setDragging] = useState(false);
  /** Where the composer was on screen when it was let go, to glide from. */
  const from = useRef<DOMRect | null>(null);
  const [landing, setLanding] = useState(0);

  useLayoutEffect(() => {
    const el = floatRef.current;
    const before = from.current;
    from.current = null;
    if (!el || !before) return;
    const after = el.getBoundingClientRect();
    el.style.transition = "none";
    el.style.transform = `translate(${before.left - after.left}px, ${before.top - after.top}px)`;
    void el.offsetWidth;
    el.style.transition = "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)";
    el.style.transform = "";
    const done = () => {
      el.style.transition = "";
      el.removeEventListener("transitionend", done);
    };
    el.addEventListener("transitionend", done);
  }, [landing, floatRef]);

  const onGripDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const el = floatRef.current;
      const area = el?.offsetParent as HTMLElement | null;
      if (!el || !area || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const grip = event.currentTarget;
      grip.setPointerCapture(event.pointerId);
      const startX = event.clientX;
      const startY = event.clientY;
      const size = { width: el.offsetWidth, height: el.offsetHeight };
      el.style.transition = "none";
      setDragging(true);
      let target = spot;

      const move = (e: PointerEvent) => {
        el.style.transform = `translate(${e.clientX - startX}px, ${e.clientY - startY}px)`;
        const box = area.getBoundingClientRect();
        const next = spotAt((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
        if (next.h !== target.h || next.v !== target.v) {
          target = next;
          setGhost({ ...next, ...size });
        }
      };
      const up = () => {
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("pointerup", up);
        grip.removeEventListener("pointercancel", up);
        from.current = el.getBoundingClientRect();
        el.style.transform = "";
        el.style.transition = "";
        setDragging(false);
        setGhost(null);
        setSpot(target);
        setLanding((n) => n + 1);
        try {
          localStorage.setItem(KEY, JSON.stringify(target));
        } catch {
          /* it just will not be remembered */
        }
      };
      setGhost({ ...target, ...size });
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
      grip.addEventListener("pointercancel", up);
    },
    [floatRef, spot],
  );

  return { spot, ghost, dragging, onGripDown };
}
