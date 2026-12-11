/**
 * One canvas for every page of the Design canvas, moved by the compositor while the camera pans.
 *
 * - The canvas is bigger than the screen (a margin of `OVERSCAN` of the view on every side). The pages are drawn into it
 *   once, for one camera position; while the camera only pans, the canvas is moved with a CSS transform, which the
 *   compositor does by itself: no JavaScript drawing and no new buffer per frame.
 * - The pages are drawn again when the zoom changes, when a pan has gone past the margin, when something in a page changes,
 *   and a moment after a pan ends (so the picture lands exactly where the camera is and tiles load for where it is).
 * - One canvas instead of one per layer: every extra full-screen canvas is a compositing layer of its own.
 */

import type { PageCamera } from "./pageEngine";

export interface StageLayer {
  /** Whether any of the layer's pages is on screen. */
  shows(): boolean;
  /** Paints the layer's pages. The canvas is already cleared and sized. */
  paint(): void;
}

interface View {
  x: number;
  y: number;
  scale: number;
}

/** The margin around the screen, as a share of the view, on every side. */
const OVERSCAN = 0.35;
/** A pan may use this much of the margin before the pages are drawn again. */
const USE_OF_MARGIN = 0.8;
/** The canvas is drawn again once the camera has been still this long (shorter than the engines' own rest time). */
const SETTLE_MS = 100;
/** Most device pixels the canvas may be wide or tall. */
const MAX_EDGE = 6144;

export class PageStage {
  private layers = new Set<StageLayer>();
  private painted = false;
  /** The camera the canvas was last drawn for. */
  private render: View | null = null;
  private mx = 0;
  private my = 0;
  private timer = 0;
  private observer: ResizeObserver | null = null;
  private disposed = false;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private camera: PageCamera,
  ) {
    const parent = canvas.parentElement;
    Object.assign(canvas.style, { position: "absolute", willChange: "transform", pointerEvents: "none" });
    if (parent) {
      this.layout(parent);
      this.observer = new ResizeObserver(() => this.layout(parent));
      this.observer.observe(parent);
    }
  }

  /** The camera the pages are drawn with, in the canvas's own coordinates (its corner is the margin's outer edge). */
  get view(): View {
    const r = this.render ?? this.camera.latest.current;
    return { x: r.x + this.mx, y: r.y + this.my, scale: r.scale };
  }

  add(layer: StageLayer) {
    this.layers.add(layer);
    return () => {
      this.layers.delete(layer);
    };
  }

  dispose() {
    this.disposed = true;
    window.clearTimeout(this.timer);
    this.observer?.disconnect();
  }

  /** Sizes the canvas to the parent plus the margin. */
  private layout(parent: HTMLElement) {
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (w === 0 || h === 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const limit = MAX_EDGE / dpr;
    this.mx = Math.max(0, Math.min(Math.round(w * OVERSCAN), Math.floor((limit - w) / 2)));
    this.my = Math.max(0, Math.min(Math.round(h * OVERSCAN), Math.floor((limit - h) / 2)));
    const { style } = this.canvas;
    style.left = `${-this.mx}px`;
    style.top = `${-this.my}px`;
    style.width = `${w + this.mx * 2}px`;
    style.height = `${h + this.my * 2}px`;
    this.render = null;
  }

  /** Called for every camera step, inside the canvas's own animation frame. */
  onCamera(view: View) {
    if (this.disposed) return;
    const r = this.render;
    const dxMax = this.mx * USE_OF_MARGIN;
    const dyMax = this.my * USE_OF_MARGIN;
    if (!r || view.scale !== r.scale || Math.abs(view.x - r.x) > dxMax || Math.abs(view.y - r.y) > dyMax) {
      this.draw();
      return;
    }
    // A pan: the picture stays, the compositor moves it. Whole device pixels, so it is not resampled.
    const dpr = window.devicePixelRatio || 1;
    const dx = Math.round((view.x - r.x) * dpr) / dpr;
    const dy = Math.round((view.y - r.y) * dpr) / dpr;
    this.canvas.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(this.draw, SETTLE_MS);
  }

  /** Draws all layers now, for the camera as it is, and puts the canvas back where it belongs. */
  draw = () => {
    if (this.disposed) return;
    const shown = [...this.layers].some((layer) => layer.shows());
    this.render = { ...this.camera.latest.current };
    this.canvas.style.transform = "";
    // Nothing on screen and nothing left from the last draw: no need to clear and present an empty canvas.
    if (!shown && !this.painted) return;
    this.painted = shown;
    const gl = this.canvas.getContext("webgl2");
    if (!gl || gl.isContextLost()) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const layer of this.layers) layer.paint();
  };
}
