import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";

interface ChatResizerProps {
  width: number;
  side: "left" | "right";
  min: number;
  /** Largest width allowed right now. The parent keeps room for the canvas. */
  limit: () => number;
  onWidth: (width: number) => void;
  ariaLabel?: string;
  /** Extra class for a handle somewhere else (the sidebar's sits lower, clear of the window's title bar). */
  className?: string;
}

/**
 * Handle in the 12px gap between the chat card and the canvas card. Drag it, or use the arrow keys.
 * The handle is 8px wide and centered in the gap, so its left edge is width + 2.
 */
export function ChatResizer({
  width,
  side,
  min,
  limit,
  onWidth,
  ariaLabel = "Ubah lebar chat",
  className,
}: ChatResizerProps) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const clamp = (value: number) => Math.round(Math.min(limit(), Math.max(min, value)));

  const setSelecting = (locked: boolean) => {
    const val = locked ? "none" : "";
    document.body.style.userSelect = val;
    document.body.style.webkitUserSelect = val;
    document.body.style.cursor = locked ? "col-resize" : "";
    // Panels that animate their width follow the pointer at once while it drags.
    document.documentElement.classList.toggle("is-resizing", locked);
  };

  useEffect(() => () => setSelecting(false), []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = { x: event.clientX, width };
    setSelecting(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const origin = drag.current;
    if (!origin) return;
    const delta = side === "left" ? event.clientX - origin.x : origin.x - event.clientX;
    onWidth(clamp(origin.width + delta));
  };

  const endDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    setSelecting(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const grow = side === "left" ? event.key === "ArrowRight" : event.key === "ArrowLeft";
    onWidth(clamp(width + (grow ? 16 : -16)));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={limit()}
      aria-valuenow={width}
      tabIndex={0}
      className={className ? `chat-resizer ${className}` : "chat-resizer"}
      style={side === "left" ? { left: width } : { right: width }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    />
  );
}
