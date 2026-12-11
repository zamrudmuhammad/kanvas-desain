import { useEffect, type RefObject } from "react";

/** `also` is a second area that counts as inside (a popover portalled out of `root`). */
export function useDismiss(
  open: boolean,
  root: RefObject<HTMLElement | null>,
  close: () => void,
  also?: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const inside = (area?: RefObject<HTMLElement | null>) => event.target instanceof Node && !!area?.current?.contains(event.target);
      if (inside(root) || inside(also)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, root, close, also]);
}
