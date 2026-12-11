/**
 * Draws the pages of the Design canvas as pictures, the way brijr/gui's board does, instead of running them.
 *
 * - Each page is photographed once by a hidden native web view (`page_capture` in src-tauri/src/capture.rs) at 2x.
 * - The pictures are WebGL textures drawn in screen space, so a pan or zoom only moves a few rectangles.
 * - Zoomed in past what the picture holds, and once the camera has rested for a moment, the part of the page in view is
 *   photographed again at the zoom (a "sharp tile") and drawn over the picture.
 */

import { invoke } from "@tauri-apps/api/core";
import { prepareFrameHtml } from "./motion";
import { PageGL, type PageTexture, type Rect } from "./pageGL";
import { pageStats } from "./paintTiming";

export interface PageSpec {
  key: string;
  html: string | undefined;
  /** The page's committed box; while it is being dragged the element's CSS variables hold the live one. */
  x: number;
  y: number;
  width: number;
  height: number;
}

interface View {
  x: number;
  y: number;
  scale: number;
}

export interface PageCamera {
  latest: { current: View };
  subscribe: (listener: (view: View) => void) => () => void;
}

/** Device pixels a picture holds for each CSS pixel of the page. */
const THUMB_DENSITY = 2;
/** What a layer may hold (WebKit composites at most about 8192 pixels a side) and what one picture may cost. */
const MAX_EDGE = 8192;
const MAX_PIXELS = 24_000_000;
const TILE_STEP = 0.25;
const MAX_TILE_SCALE = 4;
/** A picture with this much less than the screen shows is still sharp enough. */
const SHARP_SLACK = 1.1;
/** A tile this many times denser than the zoom needs is made again. */
const TILE_EXCESS = 1.5;
/** Pictures are kept at 0.5x, 1x or 2x, whichever the zoom needs, so a zoomed-out canvas does not hold full-size textures. */
const tierFor = (need: number, captured: number) => Math.min(need <= 0.6 ? 0.5 : need <= 1.1 ? 1 : THUMB_DENSITY, captured);
/** Textures wider than this get mip levels (smaller ones cost more in allocations than they save). */
const MIPS_ABOVE = 360;

/** A tile reaches this share of the view past what is in view, each side, so a small pan needs nothing new. */
const TILE_MARGIN = 0.1;
/** Sharp tiles, and bigger pictures, are asked for once the camera has been still this long. */
const REST_MS = 150;
/** Smaller pictures (to give memory back) wait for this much stillness, so a pause mid-zoom never costs a new upload. */
const SETTLE_MS = 1500;
/** Pictures of pages out of view are given up past this many bytes, longest unseen first. */
const BUDGET = 320 * 1048576;

interface Picture {
  tex: PageTexture;
  /** Device pixels per CSS pixel this texture holds (0.5, 1 or the capture's own). */
  tier: number;
  /** The page's CSS size when it was taken, and the signature it was taken for. */
  cssW: number;
  cssH: number;
  sig: string;
}

interface Tile {
  tex: PageTexture;
  /** The part of the page, in its CSS pixels. */
  rect: Rect;
  /** The scale it was asked for (the picture may come back a pixel off), and whether it had to be cut down to fit. */
  asked: number;
  limited: boolean;
  sig: string;
}

interface Page {
  spec: PageSpec;
  /** Changes when the html or the committed size does: what the pictures must match. */
  sig: string;
  picture: Picture | null;
  /** The photograph as taken, kept so the picture can be made again for another zoom without asking the native side. */
  blob: Blob | null;
  captured: number;
  tile: Tile | null;
  failed: string | null;
  element: HTMLElement | null;
  seen: number;
}

type Job =
  | { kind: "picture"; page: Page }
  | { kind: "retier"; page: Page; tier: number }
  | { kind: "tile"; page: Page; rect: Rect; scale: number; limited: boolean };

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};

const signatureOf = (spec: PageSpec) =>
  spec.html === undefined ? "" : `${hash(spec.html)}.${spec.html.length}|${spec.width}x${spec.height}`;

/** The picture's scale: 2x unless that would be more than a layer or the budget allows. */
const pictureScale = (w: number, h: number) =>
  Math.min(THUMB_DENSITY, MAX_EDGE / w, MAX_EDGE / h, Math.sqrt(MAX_PIXELS / (w * h)));

const covers = (outer: Rect, inner: Rect) =>
  outer.x <= inner.x + 0.5 &&
  outer.y <= inner.y + 0.5 &&
  outer.x + outer.w >= inner.x + inner.w - 0.5 &&
  outer.y + outer.h >= inner.y + inner.h - 0.5;

/** Shrinks `rect` about its middle until a tile of it at `scale` is within a layer and the budget. */
const fitTile = (rect: Rect, scale: number): Rect => {
  let { x, y, w, h } = rect;
  const limit = Math.min(1, MAX_EDGE / (w * scale), MAX_EDGE / (h * scale), Math.sqrt(MAX_PIXELS / (w * h * scale * scale)));
  if (limit < 1) {
    const nw = Math.floor(w * limit);
    const nh = Math.floor(h * limit);
    x += (w - nw) / 2;
    y += (h - nh) / 2;
    w = nw;
    h = nh;
  }
  return { x: Math.floor(x), y: Math.floor(y), w: Math.ceil(w), h: Math.ceil(h) };
};

export class PageEngine {
  private painter: PageGL;
  private pages = new Map<string, Page>();
  private size = { width: 0, height: 0 };
  private density = 1;
  private radius = 12;
  private rested = true;
  private settled = true;
  private restTimer = 0;
  private settleTimer = 0;
  private frame = 0;
  private busy = false;
  private lost = false;
  private disposed = false;
  private offCamera: () => void;
  private observer: ResizeObserver;

  constructor(
    private canvas: HTMLCanvasElement,
    private camera: PageCamera,
  ) {
    this.painter = new PageGL(canvas);
    this.measureRadius();
    this.observer = new ResizeObserver(() => {
      this.measure();
      this.draw();
    });
    this.observer.observe(canvas);
    this.measure();
    this.offCamera = camera.subscribe(this.onCamera);
    window.addEventListener("design-page-move", this.draw);
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);
  }

  /** What is on the canvas now. Pictures of pages whose html or size changed are taken again. */
  setPages(specs: PageSpec[]) {
    const keep = new Set<string>();
    for (const spec of specs) {
      keep.add(spec.key);
      let page = this.pages.get(spec.key);
      if (!page) {
        page = { spec, sig: "", picture: null, blob: null, captured: THUMB_DENSITY, tile: null, failed: null, element: null, seen: 0 };
        this.pages.set(spec.key, page);
      }
      page.spec = spec;
      const sig = signatureOf(spec);
      if (sig !== page.sig) {
        page.sig = sig;
        page.failed = null;
        // The old tile is for another page; the old picture stays until the new one is in.
        this.dropTile(page);
      }
    }
    for (const [key, page] of this.pages) {
      if (keep.has(key)) continue;
      this.dropTile(page);
      this.dropPicture(page);
      page.blob = null;
      this.pages.delete(key);
    }
    this.draw();
    this.pump();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    window.clearTimeout(this.restTimer);
    window.clearTimeout(this.settleTimer);
    this.offCamera();
    this.observer.disconnect();
    window.removeEventListener("design-page-move", this.draw);
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    for (const page of this.pages.values()) {
      this.dropTile(page);
      this.dropPicture(page);
    }
    this.pages.clear();
    this.publish();
  }

  private measure() {
    this.size = { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
    this.density = window.devicePixelRatio || 1;
    this.painter.resize(this.size.width, this.size.height, this.density);
  }

  private measureRadius() {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;width:var(--radius-control, 12px)";
    document.body.appendChild(probe);
    this.radius = probe.getBoundingClientRect().width || 12;
    probe.remove();
  }

  private onCamera = () => {
    this.rested = false;
    this.settled = false;
    window.clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => {
      this.settled = true;
      this.pump();
    }, SETTLE_MS);
    window.clearTimeout(this.restTimer);
    this.restTimer = window.setTimeout(() => {
      this.rested = true;
      this.pump();
    }, REST_MS);
    this.draw();
  };

  private onLost = (event: Event) => {
    event.preventDefault();
    this.lost = true;
    for (const page of this.pages.values()) {
      page.picture = null;
      page.tile = null;
    }
    this.publish();
  };

  private onRestored = () => {
    this.painter = new PageGL(this.canvas);
    this.lost = false;
    this.measure();
    this.draw();
    this.pump();
  };

  /** The page's box on screen, in CSS pixels, from the element's live variables (a drag moves them before React knows). */
  private place(page: Page, view: View) {
    if (!page.element || !page.element.isConnected) {
      page.element = document.querySelector(".canvas-world")?.querySelector<HTMLElement>(`.design-page[data-key="${CSS.escape(page.spec.key)}"]`) ?? null;
    }
    const style = page.element?.style;
    const num = (name: string, fallback: number) => {
      const value = style ? parseFloat(style.getPropertyValue(name)) : NaN;
      return Number.isFinite(value) ? value : fallback;
    };
    const z = view.scale;
    return {
      x: Math.round(view.x + num("--fx", page.spec.x) * z),
      y: Math.round(view.y + num("--fy", page.spec.y) * z),
      w: Math.round(num("--fw", page.spec.width) * z),
      h: Math.round(num("--fh", page.spec.height) * z),
    };
  }

  private visible(box: Rect) {
    return box.x < this.size.width && box.y < this.size.height && box.x + box.w > 0 && box.y + box.h > 0;
  }

  /** Paints now. Called from the camera's own step so the pictures move with the labels above them. */
  draw = () => {
    if (this.disposed || this.lost) return;
    try {
      this.paint();
    } catch (error) {
      if (!this.drawFailed) console.warn("page layer draw failed:", error);
      this.drawFailed = true;
    }
  };

  private drawFailed = false;

  private paint() {
    const view = this.camera.latest.current;
    if ((window.devicePixelRatio || 1) !== this.density) this.measure();
    const now = performance.now();
    this.painter.begin();
    const radius = this.radius * view.scale;
    for (const page of this.pages.values()) {
      const box = this.place(page, view);
      if (!this.visible(box)) continue;
      page.seen = now;
      const { picture, tile } = page;
      if (picture) {
        const at = { x: box.x, y: box.y, w: Math.round(picture.cssW * view.scale), h: Math.round(picture.cssH * view.scale) };
        this.painter.draw(picture.tex, at, box, radius);
      }
      if (tile && tile.sig === page.sig) {
        const at = {
          x: box.x + tile.rect.x * view.scale,
          y: box.y + tile.rect.y * view.scale,
          w: tile.rect.w * view.scale,
          h: tile.rect.h * view.scale,
        };
        this.painter.draw(tile.tex, at, box, radius);
      }
    }
  }

  private invalidate() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private dropTile(page: Page) {
    if (!page.tile) return;
    if (!this.lost) this.painter.release(page.tile.tex);
    page.tile = null;
    this.publish();
  }

  private dropPicture(page: Page) {
    if (!page.picture) return;
    if (!this.lost) this.painter.release(page.picture.tex);
    page.picture = null;
    this.publish();
  }

  private publish() {
    let bytes = 0;
    let pictures = 0;
    let tiles = 0;
    for (const page of this.pages.values()) {
      if (page.picture) {
        bytes += page.picture.tex.bytes;
        pictures++;
      }
      if (page.tile) {
        bytes += page.tile.tex.bytes;
        tiles++;
      }
    }
    pageStats.bytes = bytes;
    pageStats.pictures = pictures;
    pageStats.tiles = tiles;
  }

  /** Gives up pictures of pages out of view, longest unseen first, while over budget. */
  private trim() {
    let bytes = 0;
    for (const page of this.pages.values()) bytes += (page.picture?.tex.bytes ?? 0) + (page.tile?.tex.bytes ?? 0);
    if (bytes <= BUDGET) return;
    const view = this.camera.latest.current;
    const out = [...this.pages.values()]
      .filter((page) => page.picture && !this.visible(this.place(page, view)))
      .sort((a, b) => a.seen - b.seen);
    for (const page of out) {
      if (bytes <= BUDGET) break;
      bytes -= page.picture?.tex.bytes ?? 0;
      this.dropPicture(page);
    }
  }

  /** What to photograph next: a missing picture first (what is in view before what is not), then sharp tiles once at rest. */
  private nextJob(): Job | null {
    const view = this.camera.latest.current;
    const entries = [...this.pages.values()]
      .filter((page) => page.sig !== "" && page.failed !== page.sig)
      .map((page) => ({ page, box: this.place(page, view) }));
    const stale = entries
      .filter(({ page }) => page.picture?.sig !== page.sig)
      .sort((a, b) => Number(this.visible(b.box)) - Number(this.visible(a.box)) || b.page.seen - a.page.seen);
    if (stale.length) return { kind: "picture", page: stale[0].page };

    if (this.rested) {
      const need = view.scale * this.density;
      const wrong = entries
        .filter(({ page }) => {
          if (!page.picture || !page.blob) return false;
          const want = tierFor(need, page.captured);
          // Bigger as soon as the camera rests; smaller only once it has been still a while.
          return page.picture.tier < want - 0.01 || (this.settled && page.picture.tier > want + 0.01);
        })
        .sort((a, b) => Number(this.visible(b.box)) - Number(this.visible(a.box)));
      if (wrong.length) return { kind: "retier", page: wrong[0].page, tier: tierFor(need, wrong[0].page.captured) };
    }

    for (const { page } of entries) {
      if (!this.visible(this.place(page, view))) this.dropTile(page);
    }
    if (!this.rested) return null;
    const dpr = this.density;
    for (const { page, box } of entries) {
      if (!this.visible(box) || !page.picture) continue;
      const need = view.scale * dpr;
      const held = page.picture.tex.width / page.picture.cssW;
      if (need <= held * SHARP_SLACK) {
        this.dropTile(page);
        continue;
      }
      const scale = Math.min(MAX_TILE_SCALE, Math.ceil(need / TILE_STEP) * TILE_STEP);
      const { width: W, height: H } = page.spec;
      const inView: Rect = {
        x: Math.max(0, -(box.x) / view.scale),
        y: Math.max(0, -(box.y) / view.scale),
        w: 0,
        h: 0,
      };
      inView.w = Math.min(W, (this.size.width - box.x) / view.scale) - inView.x;
      inView.h = Math.min(H, (this.size.height - box.y) / view.scale) - inView.y;
      if (inView.w <= 0 || inView.h <= 0) continue;
      const tile = page.tile;
      if (tile && tile.sig === page.sig && tile.asked >= scale - 1e-6 && tile.asked <= scale * TILE_EXCESS && (tile.limited || covers(tile.rect, inView))) {
        continue;
      }
      const mx = (TILE_MARGIN * this.size.width) / view.scale;
      const my = (TILE_MARGIN * this.size.height) / view.scale;
      const x0 = Math.max(0, inView.x - mx);
      const y0 = Math.max(0, inView.y - my);
      const x1 = Math.min(W, inView.x + inView.w + mx);
      const y1 = Math.min(H, inView.y + inView.h + my);
      const wanted = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      const rect = fitTile(wanted, scale);
      return { kind: "tile", page, rect, scale, limited: rect.w < Math.floor(wanted.w) - 1 || rect.h < Math.floor(wanted.h) - 1 };
    }
    return null;
  }

  private async photograph(page: Page, rect: Rect | null, scale: number): Promise<Blob> {
    const { spec } = page;
    const buffer = await invoke<ArrayBuffer>("page_capture", {
      key: spec.key,
      html: prepareFrameHtml(spec.html ?? ""),
      width: spec.width,
      height: spec.height,
      scale,
      rect: rect ? [rect.x, rect.y, rect.w, rect.h] : null,
    });
    return new Blob([buffer], { type: "image/png" });
  }

  /** The photograph as a bitmap at `tier` device pixels per CSS pixel (resized when that is below what was taken). */
  private decode(page: Page, blob: Blob, tier: number): Promise<ImageBitmap> {
    return tier < page.captured - 0.01
      ? createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(page.spec.width * tier)), resizeQuality: "high" })
      : createImageBitmap(blob);
  }

  pump() {
    if (this.busy || this.disposed || this.lost) return;
    const job = this.nextJob();
    if (!job) return;
    this.busy = true;
    void this.run(job).finally(() => {
      this.busy = false;
      this.pump();
    });
  }

  private async run(job: Job) {
    const { page } = job;
    const sig = page.sig;
    const stale = () => this.disposed || this.lost || this.pages.get(page.spec.key) !== page || page.sig !== sig;
    try {
      if (job.kind === "picture") {
        const { width, height } = page.spec;
        const scale = pictureScale(width, height);
        const blob = await this.photograph(page, null, scale);
        if (stale()) return;
        page.blob = blob;
        page.captured = scale;
        await this.setPicture(page, tierFor(this.camera.latest.current.scale * this.density, scale), sig);
      } else if (job.kind === "retier") {
        if (page.blob) await this.setPicture(page, job.tier, sig);
      } else {
        const blob = await this.photograph(page, job.rect, job.scale);
        const bitmap = await createImageBitmap(blob);
        if (stale()) {
          bitmap.close();
          return;
        }
        const tex = await this.painter.upload(bitmap, false, stale);
        bitmap.close();
        if (!tex) return;
        const old = page.tile;
        page.tile = { tex, rect: job.rect, asked: job.scale, limited: job.limited, sig };
        if (old) this.painter.release(old.tex);
      }
      this.trim();
      this.publish();
      this.invalidate();
    } catch (error) {
      page.failed = sig;
      console.warn(`page_capture failed for ${page.spec.key}:`, error);
    }
  }

  /** Makes the page's picture from its photograph at `tier`, and puts it in place of the one it had. */
  private async setPicture(page: Page, tier: number, sig: string) {
    if (!page.blob) return;
    const bitmap = await this.decode(page, page.blob, tier);
    if (this.disposed || this.lost || this.pages.get(page.spec.key) !== page || page.sig !== sig) {
      bitmap.close();
      return;
    }
    const tex = await this.painter.upload(bitmap, bitmap.width > MIPS_ABOVE, () => this.disposed || this.lost || this.pages.get(page.spec.key) !== page || page.sig !== sig);
    const held = bitmap.width / page.spec.width;
    bitmap.close();
    if (!tex) return;
    const old = page.picture;
    page.picture = { tex, tier: Math.min(tier, held > 0 ? Math.round(held * 100) / 100 : tier), cssW: page.spec.width, cssH: page.spec.height, sig };
    if (old) this.painter.release(old.tex);
  }
}
