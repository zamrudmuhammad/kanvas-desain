import { useRef, type KeyboardEvent, type PointerEvent } from "react";

interface ChatResizerProps {
  width: number;
  min: number;
  /** Largest width allowed right now. The parent keeps room for the canvas. */
  limit: () => number;
  onWidth: (width: number) => void;
}

/**
 * Handle in the 12px gap between the chat card and the canvas card. Drag it, or use the arrow keys.
 * The handle is 8px wide and centered in the gap, so its left edge is width + 2.
 */
export function ChatResizer({ width, min, limit, onWidth }: ChatResizerProps) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const clamp = (value: number) => Math.round(Math.min(limit(), Math.max(min, value)));

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    drag.current = { x: event.clientX, width };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const origin = drag.current;
    if (origin) onWidth(clamp(origin.width + event.clientX - origin.x));
  };

  const endDrag = () => {
    drag.current = null;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    onWidth(clamp(width + (event.key === "ArrowRight" ? 16 : -16)));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Ubah lebar chat"
      aria-valuemin={min}
      aria-valuemax={limit()}
      aria-valuenow={width}
      tabIndex={0}
      className="chat-resizer"
      style={{ left: width + 2 }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    />
  );
}
