/**
 * Layers that are bigger than the screen and are moved with a CSS transform while the camera pans (the page canvas, the
 * vector canvas, the labels). They share these numbers so that all of them keep up with the camera the same way.
 */

/** The margin around the screen, as a share of the view, on every side. */
export const OVERSCAN = 0.35;
/** A pan may use this much of the margin before the layer is drawn again. */
export const USE_OF_MARGIN = 0.8;
/** A layer is drawn again once the camera has been still this long. */
export const SETTLE_MS = 100;
/** Most device pixels a layer may be wide or tall. */
export const MAX_EDGE = 6144;

export interface CameraLike {
  x: number;
  y: number;
  scale: number;
}

/** The margin, in CSS pixels, for a view of `w` x `h`. */
export function margins(w: number, h: number): { mx: number; my: number } {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const limit = MAX_EDGE / dpr;
  return {
    mx: Math.max(0, Math.min(Math.round(w * OVERSCAN), Math.floor((limit - w) / 2))),
    my: Math.max(0, Math.min(Math.round(h * OVERSCAN), Math.floor((limit - h) / 2))),
  };
}

/** While zooming, a layer is scaled (a bitmap scale by the compositor) as long as it stays within this ratio of how it was drawn. */
export const ZOOM_MIN = 0.75;
export const ZOOM_MAX = 1.5;

/**
 * Whether a layer drawn for `drawn` can follow `now` by moving (and, with `zoom`, scaling) only, given its margin. A layer that
 * is scaled needs `transform-origin` at the screen's corner: (`mx`px, `my`px) of the layer.
 */
export function canFollow(now: CameraLike, drawn: CameraLike | null, mx: number, my: number, zoom = false): drawn is CameraLike {
  if (!drawn) return false;
  const k = now.scale / drawn.scale;
  if (zoom ? k < ZOOM_MIN || k > ZOOM_MAX : k !== 1) return false;
  // Where the screen's corner falls in the layer, in screen pixels: it must stay inside the margin.
  const tx = now.x - drawn.x * k;
  const ty = now.y - drawn.y * k;
  return Math.abs(tx) <= mx * USE_OF_MARGIN && Math.abs(ty) <= my * USE_OF_MARGIN;
}

/** The transform that takes a layer drawn for `drawn` to `now`; a pan is whole device pixels, so it is not resampled. */
export function followTransform(now: CameraLike, drawn: CameraLike): string {
  const k = now.scale / drawn.scale;
  const tx = now.x - drawn.x * k;
  const ty = now.y - drawn.y * k;
  if (k === 1) {
    const dpr = window.devicePixelRatio || 1;
    return `translate3d(${Math.round(tx * dpr) / dpr}px, ${Math.round(ty * dpr) / dpr}px, 0)`;
  }
  return `translate3d(${tx}px, ${ty}px, 0) scale(${k})`;
}
