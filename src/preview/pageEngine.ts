/**
 * Draws the pages of the Design canvas as pictures, the way brijr/gui's board does, instead of running them.
 *
 * - Each page is photographed once by a hidden native web view (`page_capture` in src-tauri/src/capture.rs): a whole-page
 *   picture at 2x, then a grid of 4x detail tiles baked in the background. Nothing is ever photographed because the camera
 *   moved: panning and zooming only choose which finished pictures to show.
 * - Photographs are asked for only while the canvas is idle, and only when the page's html or size has no photograph on
 *   disk yet (pageCache.ts); an unchanged page is read back, also after a restart.
 * - The pictures are WebGL textures drawn in screen space, so a pan or zoom only moves a few rectangles.
 */

import { invoke } from "@tauri-apps/api/core";
import { inlineAssets } from "./assetInline";
import { prepareFrameHtml } from "./motion";
import { cacheForget, cacheGet, cachePut, contentKey } from "./pageCache";
import { PageGL, type PageTexture, type Rect } from "./pageGL";
import type { PageStage } from "./pageStage";
import { pageStats, setPageStatus } from "./paintTiming";
import { notifyError } from "../components/ErrorToast";

const CAPTURE_TIMEOUT_MS = 25000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`${label} timeout (${Math.round(ms / 1000)}s)`)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export interface PageSpec {
  key: string;
  html: string | undefined;
  /** The page's committed box; while it is being dragged the element's CSS variables hold the live one. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** What the page's local files looked like (see assetStamps.ts): a change makes it be photographed again. */
  stamp?: string;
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

/** Device pixels a whole-page picture holds for each CSS pixel. */
const THUMB_DENSITY = 2;
/** What a layer may hold (WebKit composites at most about 8192 pixels a side) and what one picture may cost. */
const MAX_EDGE = 8192;
const MAX_PIXELS = 24_000_000;
/** Detail tiles: a grid of squares this many CSS pixels wide, photographed at this many device pixels per CSS pixel. */
const TILE_CSS = 256;
const TILE_SCALE = 4;
const TILE_QUALITY = 0.9;
/** The most tiles one page is planned with (a page 60,000 px tall at desktop width). Only the ones in view are ever photographed, and the cache keeps
 * the ones used last, so a very long page stays sharp all the way down. */
const MAX_TILES = 3000;
/** Tiles are photographed where you are looking (this many screens beyond the view, each way) and, for every page, the first ones from the top,
 * so a page's first screens are sharp at once; the rest of a long page is photographed when you get there. */
const BAKE_AHEAD = 1;
const PREBAKE = 48;
/** Detail tiles are made resident from this share of the picture's density on, well before they are needed. */
const PRELOAD_FROM = 0.8;
/** A tile this much denser than the zoom needs is not drawn (it would shimmer without mip levels). */
const TILE_DRAW_EXCESS = 2.5;
/** Textures wider than this get mip levels (smaller ones cost more in allocations than they save). */
const MIPS_ABOVE = 360;
/** Detail tiles are made resident this far (a share of the view) beyond what is on screen, so an ordinary pan loads nothing. */
const TILE_PRELOAD = 0.4;
/** Detail tiles are made resident once the camera has been still this long. */
const REST_MS = 150;
/** Nothing is photographed until the canvas has been idle this long (no pan, zoom, drag or resize). */
const IDLE_MS = 500;
/** Whole-page pictures held on the GPU, and the detail tiles held on top of them. */
const BUDGET = 320 * 1048576;
const TILE_BUDGET = 256 * 1048576;

/** Pictures are kept at 0.5x, 1x or 2x; only when the budget is spent is a picture made smaller than the best. */
const tierFor = (need: number, captured: number) => Math.min(need <= 0.6 ? 0.5 : need <= 1.1 ? 1 : THUMB_DENSITY, captured);

/**
 * The whole page is photographed natively at these densities too (WebKit's own rendering at that scale, so small text is
 * hinted for its size, which a downscale of a bigger picture never matches). The photographs are small files on the disk
 * cache; only the ones near the current zoom (and their neighbours) are held on the GPU.
 */
const NATIVE_TIERS = [0.2, 0.25, 0.3, 0.36, 0.43, 0.5, 0.6, 0.72, 0.86, 1, 1.2, 1.5];

interface Picture {
  tex: PageTexture;
  /** Device pixels per CSS pixel this texture holds (0.5, 1 or the capture's own). */
  tier: number;
  /** The page's CSS size when it was taken, and the signature it was taken for. */
  cssW: number;
  cssH: number;
  sig: string;
}

/** One native photograph of the whole page: on the disk cache always, on the GPU only near the current zoom. */
interface Small {
  tier: number;
  blob: Blob | null;
  tex: PageTexture | null;
  failed: boolean;
}

interface Tile {
  col: number;
  row: number;
  /** The part of the page, in its CSS pixels. */
  rect: Rect;
  /** The baked photograph (a JPEG), kept so the tile can be made resident again without asking the native side. */
  blob: Blob | null;
  tex: PageTexture | null;
  used: number;
  failed: boolean;
}

interface Page {
  spec: PageSpec;
  /** Changes when the html or the committed size does: what the pictures must match. */
  sig: string;
  /** The name the page's files carry on disk; null until its hash is known. */
  base: string | null;
  picture: Picture | null;
  /** The native photographs below the main picture's density, and the signature the list was made for. */
  smalls: Small[];
  smallsSig: string;
  /** Whether the page has been drawn from the right photograph yet (until then it waits instead of showing a soft one). */
  revealed: boolean;
  /** The whole-page photograph as taken, kept so the picture can be made again for another tier without asking native. */
  blob: Blob | null;
  blobSig: string;
  captured: number;
  tiles: Tile[];
  failed: string | null;
  element: HTMLElement | null;
  seen: number;
}

type Job =
  | { kind: "picture"; page: Page }
  | { kind: "retier"; page: Page; tier: number }
  | { kind: "smallblob"; page: Page; small: Small }
  | { kind: "smallres"; page: Page; small: Small }
  | { kind: "load"; page: Page; tile: Tile }
  | { kind: "bake"; page: Page; tile: Tile };

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};

const signatureOf = (spec: PageSpec) =>
  spec.html === undefined ? "" : `${hash(spec.html)}.${spec.html.length}|${spec.width}x${spec.height}${spec.stamp ? `|${spec.stamp}` : ""}`;

/** The picture's scale: 2x unless that would be more than a layer or the budget allows. */
const pictureScale = (w: number, h: number) =>
  Math.min(THUMB_DENSITY, MAX_EDGE / w, MAX_EDGE / h, Math.sqrt(MAX_PIXELS / (w * h)));

/** The grid of detail tiles for a page of this size. */
function planTiles(width: number, height: number): Tile[] {
  const cols = Math.ceil(width / TILE_CSS);
  const rows = Math.ceil(height / TILE_CSS);
  const tiles: Tile[] = [];
  for (let row = 0; row < rows && tiles.length < MAX_TILES; row++) {
    for (let col = 0; col < cols && tiles.length < MAX_TILES; col++) {
      const x = col * TILE_CSS;
      const y = row * TILE_CSS;
      tiles.push({
        col,
        row,
        rect: { x, y, w: Math.min(TILE_CSS, width - x), h: Math.min(TILE_CSS, height - y) },
        blob: null,
        tex: null,
        used: 0,
        failed: false,
      });
    }
  }
  return tiles;
}

const touches = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export class PageEngine {
  private painter: PageGL;
  private pages = new Map<string, Page>();
  private size = { width: 0, height: 0 };
  private density = 1;
  private radius = 20;
  private rested = true;
  private restTimer = 0;
  private lastActivity = 0;
  private idleTimer = 0;
  private frame = 0;
  private busy = false;
  private lost = false;
  private disposed = false;
  private offCamera: () => void;
  private observer: ResizeObserver;

  private removeLayer: () => void;

  constructor(
    private canvas: HTMLCanvasElement,
    private camera: PageCamera,
    private stage: PageStage,
  ) {
    this.painter = new PageGL(canvas);
    this.removeLayer = stage.add({ shows: () => this.shows(), paint: () => this.paintSafe() });
    this.measureRadius();
    this.observer = new ResizeObserver(() => {
      this.measure();
      this.draw();
    });
    this.observer.observe(canvas);
    this.measure();
    this.offCamera = camera.subscribe(this.onCamera);
    window.addEventListener("design-page-move", this.onMove);
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);
  }

  /** What is on the canvas now. Pictures of pages whose html or size changed are made again. */
  setPages(specs: PageSpec[]) {
    const keep = new Set<string>();
    for (const spec of specs) {
      keep.add(spec.key);
      let page = this.pages.get(spec.key);
      if (!page) {
        page = {
          spec,
          sig: "",
          base: null,
          picture: null,
          smalls: [],
          smallsSig: "",
          revealed: false,
          blob: null,
          blobSig: "",
          captured: THUMB_DENSITY,
          tiles: [],
          failed: null,
          element: null,
          seen: 0,
        };
        this.pages.set(spec.key, page);
      }
      page.spec = spec;
      const sig = signatureOf(spec);
      if (sig !== page.sig) {
        page.sig = sig;
        page.failed = null;
        const previousBase = page.base;
        page.base = null;
        // The old detail is for another page; the old picture stays until the new one is in.
        this.dropSmalls(page);
        this.dropTiles(page);
        page.tiles = [];
        if (spec.html !== undefined) {
          void contentKey(prepareFrameHtml(spec.html), spec.width, spec.height, spec.stamp).then((base) => {
            if (this.pages.get(spec.key) === page && page.sig === sig) {
              page.base = base;
              // The version this page had before the edit is of no use now.
              if (previousBase && previousBase !== base) cacheForget(previousBase);
              this.pump();
            }
          });
        }
      }
      this.updateStatus(page);
    }
    for (const [key, page] of this.pages) {
      if (keep.has(key)) continue;
      this.dropTiles(page);
      this.dropPicture(page);
      page.blob = null;
      setPageStatus(key, null);
      this.pages.delete(key);
    }
    this.draw();
    this.pump();
  }

  dispose() {
    this.disposed = true;
    this.removeLayer();
    cancelAnimationFrame(this.frame);
    window.clearTimeout(this.restTimer);
    window.clearTimeout(this.idleTimer);
    window.clearTimeout(this.wakeTimer);
    this.offCamera();
    this.observer.disconnect();
    window.removeEventListener("design-page-move", this.onMove);
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    for (const [key, page] of this.pages) {
      this.dropTiles(page);
      this.dropPicture(page);
      setPageStatus(key, null);
    }
    this.pages.clear();
    this.publish();
  }

  private measure() {
    this.size = { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
    this.density = Math.min(2, window.devicePixelRatio || 1);
    this.painter.resize(this.size.width, this.size.height, this.density);
    this.measureRadius();
  }

  private measureRadius() {
    const raw = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--radius-page"));
    this.radius = Number.isFinite(raw) && raw > 0 ? raw : 20;
  }

  private onCamera = () => {
    this.rested = false;
    this.lastActivity = performance.now();
    window.clearTimeout(this.restTimer);
    this.restTimer = window.setTimeout(() => {
      this.rested = true;
      this.pump();
    }, REST_MS);
  };

  private onMove = () => {
    this.lastActivity = performance.now();
  };

  private onLost = (event: Event) => {
    event.preventDefault();
    this.lost = true;
    notifyError("Render halaman terhenti (WebGL context lost)", "Muat ulang app jika gambar tidak muncul kembali.");
    for (const page of this.pages.values()) {
      page.picture = null;
      for (const small of page.smalls) small.tex = null;
      for (const tile of page.tiles) tile.tex = null;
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

  /** The part of the page (CSS pixels) the screen shows, or null when none of it is in view. */
  /** The tiles of a page worth photographing now: the first ones from the top, and the ones around what is on screen. */
  private bakeable(page: Page, box: Rect, view: View): Tile[] {
    const near = this.visible(box) ? this.inView(page, box, view, BAKE_AHEAD) : null;
    return page.tiles.filter((tile, index) => !tile.blob && !tile.failed && (index < PREBAKE || (near !== null && touches(tile.rect, near))));
  }

  private inView(page: Page, box: Rect, view: View, margin = 0): Rect | null {
    const mx = (margin * this.size.width) / view.scale;
    const my = (margin * this.size.height) / view.scale;
    const x0 = Math.max(0, -box.x / view.scale - mx);
    const y0 = Math.max(0, -box.y / view.scale - my);
    const x1 = Math.min(page.spec.width, (this.size.width - box.x) / view.scale + mx);
    const y1 = Math.min(page.spec.height, (this.size.height - box.y) / view.scale + my);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }

  /** Asks the stage to draw all layers now. */
  draw = () => {
    if (this.disposed || this.lost) return;
    this.stage.draw();
  };

  shows() {
    if (this.disposed || this.lost) return false;
    const view = this.camera.latest.current;
    for (const page of this.pages.values()) if (this.visible(this.place(page, view))) return true;
    return false;
  }

  paintSafe() {
    if (this.disposed || this.lost) return;
    try {
      this.paint();
    } catch (error) {
      if (!this.drawFailed) {
        console.warn("page layer draw failed:", error);
        notifyError("Gagal menggambar halaman di canvas", error instanceof Error ? error.message : String(error));
      }
      this.drawFailed = true;
    }
  }

  private drawFailed = false;

  private paint() {
    const view = this.camera.latest.current;
    if (Math.min(2, window.devicePixelRatio || 1) !== this.density) this.measure();
    const now = performance.now();
    const radius = this.radius * view.scale;
    const need = view.scale * this.density;
    this.painter.begin();
    for (const page of this.pages.values()) {
      const box = this.place(page, view);
      if (!this.visible(box)) continue;
      page.seen = now;
      const { picture } = page;
      if (picture && !this.holding(page, need)) {
        // The smallest version that still has at least the density the screen needs: nothing is magnified, and nothing is
        // shrunk by more than about 2x (a larger shrink through mip levels alone looks soft).
        let shownTex = picture.tex;
        if (page.smallsSig === picture.sig) {
          for (const small of page.smalls) {
            if (small.tex && small.tier >= need * 0.95) {
              shownTex = small.tex;
              page.revealed = true;
              break;
            }
          }
          if (shownTex === picture.tex && need * 0.95 > (page.smalls[page.smalls.length - 1]?.tier ?? 0)) page.revealed = true;
        }
        const at = { x: box.x, y: box.y, w: Math.round(picture.cssW * view.scale), h: Math.round(picture.cssH * view.scale) };
        this.painter.draw(shownTex, at, box, radius);
      }
      if (picture && picture.sig === page.sig && need > picture.tier * 1.1 && need * TILE_DRAW_EXCESS >= TILE_SCALE) {
        for (const tile of page.tiles) {
          if (!tile.tex) continue;
          tile.used = now;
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
  }

  private invalidate() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private dropTiles(page: Page) {
    for (const tile of page.tiles) {
      if (tile.tex && !this.lost) this.painter.release(tile.tex);
      tile.tex = null;
    }
    this.publish();
  }

  private dropSmalls(page: Page) {
    if (!this.lost) for (const small of page.smalls) if (small.tex) this.painter.release(small.tex);
    page.smalls = [];
    page.smallsSig = "";
  }

  private dropPicture(page: Page) {
    this.dropSmalls(page);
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
        for (const small of page.smalls) bytes += small.tex?.bytes ?? 0;
        pictures++;
      }
      for (const tile of page.tiles) {
        if (tile.tex) {
          bytes += tile.tex.bytes;
          tiles++;
        }
      }
    }
    pageStats.bytes = bytes;
    pageStats.pictures = pictures;
    pageStats.tiles = tiles;
  }

  /** What the loading indicator shows for a page. */
  /**
   * Whether the page waits for its native photographs: until every density it has is photographed, a zoom that would draw
   * from one of them shows the loading state rather than the 2x picture shrunk by the GPU, which is soft. (A zoom past the
   * highest of them draws from the 2x picture, which is the right one there.)
   */
  private holding(page: Page, need: number): boolean {
    const picture = page.picture;
    if (!picture || page.smallsSig !== picture.sig || page.smalls.length === 0) return false;
    if (need * 0.95 > page.smalls[page.smalls.length - 1].tier) return false;
    // Every density photographed, and (the first time) the one this zoom draws from on the GPU.
    if (page.smalls.some((small) => !small.blob && !small.failed)) return true;
    if (page.revealed) return false;
    const wanted = page.smalls.find((small) => small.tier >= need * 0.95);
    return !!wanted && !!wanted.blob && !wanted.tex && this.heldBytes() <= BUDGET;
  }

  private updateStatus(page: Page) {
    if (page.sig === "" || page.failed === page.sig) return setPageStatus(page.spec.key, null);
    if (!page.picture) return setPageStatus(page.spec.key, "loading");
    // A page being photographed again keeps showing its old picture, with the small indicator.
    if (page.picture.sig !== page.sig) return setPageStatus(page.spec.key, "detail");
    if (this.holding(page, this.camera.latest.current.scale * this.density)) return setPageStatus(page.spec.key, "loading");
    const view = this.camera.latest.current;
    const baking = this.bakeable(page, this.place(page, view), view).length > 0;
    setPageStatus(page.spec.key, baking ? "detail" : "ready");
  }

  private heldBytes() {
    let bytes = 0;
    for (const page of this.pages.values()) {
      bytes += page.picture?.tex.bytes ?? 0;
      for (const small of page.smalls) bytes += small.tex?.bytes ?? 0;
    }
    return bytes;
  }

  private tileBytes() {
    let bytes = 0;
    for (const page of this.pages.values()) for (const tile of page.tiles) bytes += tile.tex?.bytes ?? 0;
    return bytes;
  }

  /** Gives up pictures of pages out of view, longest unseen first, while over budget; then detail tiles. */
  private trim() {
    const view = this.camera.latest.current;
    if (this.tileBytes() > TILE_BUDGET) {
      const all = [...this.pages.values()].flatMap((page) =>
        page.tiles.filter((tile) => tile.tex).map((tile) => ({ page, tile })),
      );
      all.sort((a, b) => a.tile.used - b.tile.used);
      let bytes = this.tileBytes();
      for (const { page, tile } of all) {
        if (bytes <= TILE_BUDGET) break;
        // What is on screen right now stays.
        if (this.visible(this.place(page, view)) && performance.now() - tile.used < 1000) continue;
        bytes -= tile.tex?.bytes ?? 0;
        if (tile.tex) this.painter.release(tile.tex);
        tile.tex = null;
      }
    }
    if (this.heldBytes() <= BUDGET) return;
    let bytes = this.heldBytes();
    const out = [...this.pages.values()].filter((page) => page.picture && !this.visible(this.place(page, view))).sort((a, b) => a.seen - b.seen);
    for (const page of out) {
      if (bytes <= BUDGET) break;
      bytes -= (page.picture?.tex.bytes ?? 0) + page.smalls.reduce((sum, small) => sum + (small.tex?.bytes ?? 0), 0);
      this.dropPicture(page);
    }
  }

  /**
   * The tier a picture is made at: the best the photograph holds while memory allows, so that zooming in and out never
   * has to swap a small picture for a big one; the zoom's own need only when the budget is spent.
   */
  private pictureTier(page: Page) {
    const best = Math.min(THUMB_DENSITY, page.captured);
    const cost = page.spec.width * best * page.spec.height * best * 4 * (4 / 3);
    const own = page.picture?.tex.bytes ?? 0;
    if (this.heldBytes() - own + cost <= BUDGET) return best;
    return tierFor(this.camera.latest.current.scale * this.density, page.captured);
  }

  /** The native photographs around the zoom: the one it will draw from, and one on each side. */
  private smallsAround(page: Page, need: number): Small[] {
    const list = page.smalls;
    if (list.length === 0) return [];
    let i = list.findIndex((small) => small.tier >= need * 0.95);
    if (i < 0) i = list.length - 1;
    return list.slice(Math.max(0, i - 1), Math.min(list.length, i + 2));
  }

  /** What to do next: a missing picture first, then detail for what is zoomed on, then baking the rest. */
  private nextJob(): Job | null {
    const view = this.camera.latest.current;
    const entries = [...this.pages.values()]
      .filter((page) => page.sig !== "" && page.base !== null && page.failed !== page.sig)
      .map((page) => ({ page, box: this.place(page, view) }));
    const over = this.heldBytes() > BUDGET;

    const stale = entries
      .filter(({ page, box }) => {
        if (page.picture?.sig === page.sig) return false;
        // A picture given up for memory is made again only when it is in view.
        const remade = page.blob !== null && page.blobSig === page.sig;
        return !(remade && over && !this.visible(box));
      })
      .sort((a, b) => Number(this.visible(b.box)) - Number(this.visible(a.box)) || b.page.seen - a.page.seen);
    if (stale.length) return { kind: "picture", page: stale[0].page };

    if (this.rested && !over) {
      const wrong = entries
        .filter(({ page }) => page.picture && page.blob && page.picture.tier < this.pictureTier(page) - 0.01)
        .sort((a, b) => Number(this.visible(b.box)) - Number(this.visible(a.box)));
      if (wrong.length) return { kind: "retier", page: wrong[0].page, tier: this.pictureTier(wrong[0].page) };
    }

    // The native photographs of the whole page at lower densities: photographed once (the ones nearest the zoom first), and
    // the ones around the zoom held on the GPU, so that no zoom ever has to make one.
    {
      const need = view.scale * this.density;
      for (const { page, box } of entries.sort((x, y) => Number(this.visible(y.box)) - Number(this.visible(x.box)))) {
        if (page.picture?.sig !== page.sig || page.smallsSig !== page.sig) continue;
        const order = [...page.smalls].sort((x, y) => Math.abs(Math.log(x.tier / need)) - Math.abs(Math.log(y.tier / need)));
        const toPhotograph = order.find((small) => !small.blob && !small.failed);
        if (toPhotograph) return { kind: "smallblob", page, small: toPhotograph };
        if (this.rested && this.visible(box)) {
          const around = this.smallsAround(page, need);
          const toLoad = around.find((small) => small.blob && !small.tex);
          if (toLoad && !over) return { kind: "smallres", page, small: toLoad };
        }
      }
    }

    // Detail the zoom asks for: baked tiles near the view that are not on the GPU yet (no photograph involved).
    {
      const need = view.scale * this.density;
      for (const { page, box } of entries) {
        if (!page.picture || !this.visible(box)) continue;
        const held = page.picture.tex.width / page.picture.cssW;
        if (need <= held * PRELOAD_FROM) continue;
        const near = this.inView(page, box, view, TILE_PRELOAD);
        if (!near) continue;
        const centre = { x: near.x + near.w / 2, y: near.y + near.h / 2 };
        const wanted = page.tiles
          .filter((tile) => tile.blob && !tile.tex && touches(tile.rect, near))
          .sort((a, b) => Math.hypot(a.rect.x + a.rect.w / 2 - centre.x, a.rect.y + a.rect.h / 2 - centre.y) - Math.hypot(b.rect.x + b.rect.w / 2 - centre.x, b.rect.y + b.rect.h / 2 - centre.y));
        if (wanted.length && this.tileBytes() < TILE_BUDGET * 1.5) return { kind: "load", page, tile: wanted[0] };
      }
    }

    // Baking: the nearest tile of the page in view first, then the pages in view, then the rest from the top. Only while idle.
    if (!this.idleNow()) {
      if (entries.some(({ page, box }) => page.picture?.sig === page.sig && this.bakeable(page, box, view).length > 0)) this.wakeWhenIdle();
      return null;
    }
    const baking = entries
      .filter(({ page, box }) => page.picture?.sig === page.sig && this.bakeable(page, box, view).length > 0)
      .sort((a, b) => Number(this.visible(b.box)) - Number(this.visible(a.box)));
    for (const { page, box } of baking) {
      const near = this.visible(box) ? this.inView(page, box, view) : null;
      const centre = near ? { x: near.x + near.w / 2, y: near.y + near.h / 2 } : { x: 0, y: 0 };
      const open = this.bakeable(page, box, view);
      open.sort((a, b) => Math.hypot(a.rect.x + a.rect.w / 2 - centre.x, a.rect.y + a.rect.h / 2 - centre.y) - Math.hypot(b.rect.x + b.rect.w / 2 - centre.x, b.rect.y + b.rect.h / 2 - centre.y));
      return { kind: "bake", page, tile: open[0] };
    }
    return null;
  }

  private idleNow() {
    return performance.now() - this.lastActivity >= IDLE_MS;
  }

  private wakeTimer = 0;
  /** Looks for work again once the canvas has been idle long enough. */
  private wakeWhenIdle() {
    window.clearTimeout(this.wakeTimer);
    const wait = IDLE_MS - (performance.now() - this.lastActivity);
    this.wakeTimer = window.setTimeout(() => this.pump(), Math.max(50, wait + 20));
  }

  /** Resolves once nothing has moved on the canvas for IDLE_MS: photographs wait for this, so none ever costs a frame. */
  private untilIdle(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        if (this.disposed) return resolve();
        const wait = IDLE_MS - (performance.now() - this.lastActivity);
        if (wait <= 0) resolve();
        else this.idleTimer = window.setTimeout(check, wait + 20);
      };
      check();
    });
  }

  private async photograph(page: Page, rect: Rect | null, scale: number, quality: number | null): Promise<Blob> {
    const { spec } = page;
    const html = await withTimeout(inlineAssets(prepareFrameHtml(spec.html ?? "")), CAPTURE_TIMEOUT_MS, "inlineAssets");
    const buffer = await withTimeout(
      invoke<ArrayBuffer>("page_capture", {
        key: spec.key,
        html,
        width: spec.width,
        height: spec.height,
        scale,
        rect: rect ? [rect.x, rect.y, rect.w, rect.h] : null,
        quality,
      }),
      CAPTURE_TIMEOUT_MS,
      `page_capture (${spec.key})`,
    );
    return new Blob([buffer], { type: quality === null ? "image/png" : "image/jpeg" });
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
      this.updateStatus(job.page);
      this.pump();
    });
  }

  private async run(job: Job) {
    const { page } = job;
    const sig = page.sig;
    const base = page.base as string;
    const stale = () => this.disposed || this.lost || this.pages.get(page.spec.key) !== page || page.sig !== sig;
    try {
      if (job.kind === "picture") {
        const { width, height } = page.spec;
        if (!(page.blob && page.blobSig === sig)) {
          const name = `${base}-p.png`;
          const scale = pictureScale(width, height);
          let blob = await cacheGet(name);
          if (!blob) {
            await this.untilIdle();
            if (stale()) return;
            const started = performance.now();
            blob = await this.photograph(page, null, scale, null);
            console.debug(`[snap] photographed ${page.spec.key} picture in ${Math.round(performance.now() - started)}ms (${(blob.size / 1048576).toFixed(1)}MB)`);
            void cachePut(name, blob);
          }
          if (stale()) return;
          page.blob = blob;
          page.blobSig = sig;
          page.captured = scale;
        }
        if (page.tiles.length === 0) page.tiles = planTiles(width, height);
        await this.setPicture(page, this.pictureTier(page), sig);
        if (!stale() && page.smallsSig !== sig) {
          this.dropSmalls(page);
          page.smalls = NATIVE_TIERS.filter((tier) => tier < (page.picture?.tier ?? 2) - 0.01 && tier < page.captured).map((tier) => ({ tier, blob: null, tex: null, failed: false }));
          page.smallsSig = sig;
        }
      } else if (job.kind === "retier") {
        if (page.blob) await this.setPicture(page, job.tier, sig);
      } else if (job.kind === "smallblob") {
        // Not photographed again: a smaller picture is made from the sharp 2x photograph of the page (as GUI's thumbnails are), by
        // one high-quality resize at the moment it is drawn (see smallres). Shrinking a photograph of its own size is what made
        // small text heavy and smudged; resizing the full-density one keeps it even.
        const { small } = job;
        if (stale() || !page.blob) return;
        small.blob = page.blob;
      } else if (job.kind === "smallres") {
        const { small } = job;
        if (!small.blob) return;
        const bitmap = await this.decode(page, small.blob, small.tier);
        if (stale()) {
          bitmap.close();
          return;
        }
        // Plain LINEAR, no mip chain: a native photograph is drawn at 1 to 1.25 texels per screen pixel, where mip blending
        // would only soften it.
        const tex = await this.painter.upload(bitmap, false, stale, () => !this.rested);
        bitmap.close();
        if (!tex) return;
        small.tex = tex;
        // The ones far from the zoom give their place up.
        const need = this.camera.latest.current.scale * this.density;
        const keep = new Set(this.smallsAround(page, need));
        const index = page.smalls.indexOf(small);
        for (const other of page.smalls) {
          if (!other.tex || keep.has(other)) continue;
          if (Math.abs(page.smalls.indexOf(other) - index) <= 2) continue;
          this.painter.release(other.tex);
          other.tex = null;
        }
      } else if (job.kind === "load") {
        const { tile } = job;
        if (!tile.blob) return;
        const bitmap = await createImageBitmap(tile.blob);
        if (stale()) {
          bitmap.close();
          return;
        }
        const tex = await this.painter.upload(bitmap, false, stale);
        bitmap.close();
        if (!tex) return;
        tile.tex = tex;
        tile.used = performance.now();
      } else {
        const { tile } = job;
        const name = `${base}-t${tile.col}_${tile.row}.jpg`;
        let blob = await cacheGet(name);
        if (!blob) {
          await this.untilIdle();
          if (stale()) return;
          const started = performance.now();
          blob = await this.photograph(page, tile.rect, TILE_SCALE, TILE_QUALITY);
          console.debug(`[snap] baked ${page.spec.key} tile ${tile.col},${tile.row} in ${Math.round(performance.now() - started)}ms (${Math.round(blob.size / 1024)}KB)`);
          void cachePut(name, blob);
        }
        if (stale()) return;
        tile.blob = blob;
      }
      this.trim();
      this.publish();
      this.invalidate();
    } catch (error) {
      if (job.kind === "bake") job.tile.failed = true;
      else if (job.kind === "smallblob") job.small.failed = true;
      else if (job.kind === "smallres") job.small.blob = null;
      else page.failed = sig;
      console.warn(`page_capture failed for ${page.spec.key}:`, error);
      notifyError(`Gagal merender ${page.spec.key}`, error instanceof Error ? error.message : String(error));
    }
  }

  /** Makes the page's picture from its photograph at `tier`, and puts it in place of the one it had. */
  private async setPicture(page: Page, tier: number, sig: string) {
    if (!page.blob) return;
    const bitmap = await this.decode(page, page.blob, tier);
    const stale = () => this.disposed || this.lost || this.pages.get(page.spec.key) !== page || page.sig !== sig;
    if (stale()) {
      bitmap.close();
      return;
    }
    const tex = await this.painter.upload(bitmap, bitmap.width > MIPS_ABOVE, stale, () => !this.rested);
    const held = bitmap.width / page.spec.width;
    bitmap.close();
    if (!tex) return;
    const old = page.picture;
    page.picture = { tex, tier: Math.min(tier, held > 0 ? Math.round(held * 100) / 100 : tier), cssW: page.spec.width, cssH: page.spec.height, sig };
    if (page.smallsSig !== sig) {
      // In the same step as the picture, so no frame shows it before it knows what it has to wait for.
      this.dropSmalls(page);
      page.revealed = false;
      page.smalls = NATIVE_TIERS.filter((t) => t < page.picture!.tier - 0.01 && t < page.captured).map((t) => ({ tier: t, blob: null, tex: null, failed: false }));
      page.smallsSig = sig;
    }
    if (old) this.painter.release(old.tex);
  }
}
