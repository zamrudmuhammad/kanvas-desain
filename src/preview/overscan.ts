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

/** Whether a layer drawn for `drawn` can follow `now` by moving only, given its margin. */
export function canFollow(now: CameraLike, drawn: CameraLike | null, mx: number, my: number): drawn is CameraLike {
  return !!drawn && now.scale === drawn.scale && Math.abs(now.x - drawn.x) <= mx * USE_OF_MARGIN && Math.abs(now.y - drawn.y) <= my * USE_OF_MARGIN;
}

/** The transform that moves a layer drawn for `drawn` to `now`: whole device pixels, so it is not resampled. */
export function followTransform(now: CameraLike, drawn: CameraLike): string {
  const dpr = window.devicePixelRatio || 1;
  const dx = Math.round((now.x - drawn.x) * dpr) / dpr;
  const dy = Math.round((now.y - drawn.y) * dpr) / dpr;
  return `translate3d(${dx}px, ${dy}px, 0)`;
}
