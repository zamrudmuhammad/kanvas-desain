/**
 * The Design canvas's page layer, drawn from the page's own structure (see extract.ts) instead of from photographs:
 * the same job as `PageEngine`, with the same camera and the same page boxes.
 */

import type { PageCamera, PageSpec } from "../preview/pageEngine";
import type { PageStage } from "../preview/pageStage";
import { pageStats, setPageStatus } from "../preview/paintTiming";
import { extractScene } from "./extract";
import { ScenePainter, type PageProgram } from "./scenePainter";

interface View {
  x: number;
  y: number;
  scale: number;
}

interface Page {
  spec: PageSpec;
  sig: string;
  program: PageProgram | null;
  /** The signature `program` was built for. */
  sigBuilt: string;
  failed: string | null;
  element: HTMLElement | null;
  /** When it was last on screen (ms), and whether it was given up for memory (built again once it is in view). */
  seen: number;
  evicted: boolean;
}


/** What all pages together may hold on the GPU; pages out of view are given up past it, longest unseen first. */
const BUDGET = 1024 * 1048576;

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};

export const pageSignature = (spec: PageSpec) => (spec.html === undefined ? "" : `${hash(spec.html)}.${spec.html.length}|${spec.width}x${spec.height}${spec.stamp ? `|${spec.stamp}` : ""}`);

export class SceneEngine {
  private painter: ScenePainter;
  private pages = new Map<string, Page>();
  private size = { width: 0, height: 0 };
  private density = 1;
  private radius = 12;
  private busy = false;
  private disposed = false;
  private removeLayer: () => void;
  private offCamera: () => void;
  private observer: ResizeObserver;

  /**
   * `onDecision` hears, per page, whether it can be drawn from its structure (true) or must be photographed (false). With
   * `force`, pages are drawn here whatever they use.
   */
  constructor(
    private canvas: HTMLCanvasElement,
    private camera: PageCamera,
    private stage: PageStage,
    private onDecision?: (key: string, sig: string, drawable: boolean, reasons: string[]) => void,
    private force = false,
  ) {
    this.painter = new ScenePainter(canvas);
    this.removeLayer = stage.add({ shows: () => this.shows(), paint: () => this.paint() });
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;width:var(--radius-control, 12px)";
    document.body.appendChild(probe);
    this.radius = probe.getBoundingClientRect().width || 12;
    probe.remove();
    this.observer = new ResizeObserver(() => {
      this.measure();
      this.draw();
    });
    this.observer.observe(canvas);
    this.measure();
    this.offCamera = camera.subscribe(this.onCamera);
    window.addEventListener("design-page-move", this.onMove);
  }

  setPages(specs: PageSpec[]) {
    const keep = new Set<string>();
    for (const spec of specs) {
      keep.add(spec.key);
      let page = this.pages.get(spec.key);
      if (!page) {
        page = { spec, sig: "", program: null, sigBuilt: "", failed: null, element: null, seen: 0, evicted: false };
        this.pages.set(spec.key, page);
      }
      page.spec = spec;
      const sig = pageSignature(spec);
      if (sig !== page.sig) {
        page.sig = sig;
        page.failed = null;
      }
      // A page being read for the first time shows the loading indicator; one being re-read keeps its picture.
      if (spec.html !== undefined && !page.program && page.failed !== page.sig) setPageStatus(spec.key, "loading");
    }
    for (const [key, page] of this.pages) {
      if (keep.has(key)) continue;
      if (page.program) this.painter.release(page.program);
      setPageStatus(key, null);
      this.pages.delete(key);
    }
    this.draw();
    this.pump();
  }

  dispose() {
    this.disposed = true;
    this.removeLayer();
    this.offCamera();
    this.observer.disconnect();
    window.removeEventListener("design-page-move", this.onMove);
    for (const page of this.pages.values()) if (page.program) this.painter.release(page.program);
    this.pages.clear();
    pageStats.sceneBytes = 0;
    pageStats.scenes = 0;
  }

  private measure() {
    this.size = { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
    this.density = Math.min(2, window.devicePixelRatio || 1);
    this.painter.resize(this.size.width, this.size.height, this.density);
  }

  // The stage draws on camera and drag events (PageLayer); the engines only keep their own pages up to date.
  private onCamera = () => {};
  private onMove = () => {};

  /**
   * Drawn inside the camera event, like the labels and the vector layer. Deferring it to the next animation frame left the
   * pages a frame behind everything else on screen: measured on a recording, 44% of frames showed them out of step.
   */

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

  private visible(box: { x: number; y: number; w: number; h: number }) {
    return box.x < this.size.width && box.y < this.size.height && box.x + box.w > 0 && box.y + box.h > 0;
  }

  /** Asks the stage to draw all layers now. */
  draw = () => {
    if (this.disposed) return;
    this.stage.draw();
  };

  shows() {
    if (this.disposed) return false;
    const view = this.camera.latest.current;
    for (const page of this.pages.values()) if (page.program && this.visible(this.place(page, view))) return true;
    return false;
  }

  /**
   * Drawn inside the camera event, like the labels and the vector layer. Deferring it to the next animation frame left the
   * pages a frame behind everything else on screen: measured on a recording, 44% of frames showed them out of step.
   */
  paint() {
    if (this.disposed) return;
    const view = this.camera.latest.current;
    if (Math.min(2, window.devicePixelRatio || 1) !== this.density) this.measure();
    this.painter.begin();
    const now = performance.now();
    for (const page of this.pages.values()) {
      if (!page.program) {
        if (page.evicted && this.visible(this.place(page, view))) this.pump();
        continue;
      }
      const box = this.place(page, view);
      if (!this.visible(box)) {
        this.painter.dropCache(page.program);
        continue;
      }
      page.seen = now;
      this.painter.drawPage(page.program, box.x, box.y, box.w, box.h, view.scale, this.density, this.radius * view.scale, performance.now());
    }
  }

  /** Past the budget, gives up pages out of view (longest unseen first); they are built again when they come back. */
  private trim(keep: Page) {
    let bytes = 0;
    for (const page of this.pages.values()) bytes += page.program?.bytes ?? 0;
    if (bytes <= BUDGET) return;
    const view = this.camera.latest.current;
    const out = [...this.pages.values()]
      .filter((page) => page !== keep && page.program && !this.visible(this.place(page, view)))
      .sort((a, b) => a.seen - b.seen);
    for (const page of out) {
      if (bytes <= BUDGET) break;
      if (!page.program) continue;
      bytes -= page.program.bytes;
      this.painter.release(page.program);
      page.program = null;
      page.evicted = true;
      page.sigBuilt = "";
    }
  }

  private publish() {
    let bytes = 0;
    let count = 0;
    for (const page of this.pages.values()) {
      if (!page.program) continue;
      bytes += page.program.bytes;
      count++;
    }
    pageStats.sceneBytes = bytes;
    pageStats.scenes = count;
  }

  private pump() {
    if (this.busy || this.disposed) return;
    const view = this.camera.latest.current;
    const pending = [...this.pages.values()].filter(
      (p) => p.sig !== "" && p.failed !== p.sig && p.sigBuilt !== p.sig,
    );
    const page = pending.find((p) => this.visible(this.place(p, view))) ?? pending[0];
    if (!page) return;
    this.busy = true;
    void this.build(page).finally(() => {
      this.busy = false;
      this.pump();
    });
  }

  private async build(page: Page) {
    const sig = page.sig;
    try {
      const started = performance.now();
      const scene = await extractScene(page.spec.html ?? "", page.spec.width, page.spec.height);
      if (this.disposed || this.pages.get(page.spec.key) !== page || page.sig !== sig) {
        scene.dispose();
        return;
      }
      if (scene.unsupported.length && !this.force) {
        console.debug(`[scene] ${page.spec.key}: photographed instead (${scene.unsupported.join(", ")})`);
        scene.dispose();
        page.failed = sig;
        this.onDecision?.(page.spec.key, sig, false, scene.unsupported);
        return;
      }
      const program = await this.painter.load(scene);
      if (!this.force && program.imageOps.some(({ op }) => !program.rasters.has(op.raster))) {
        console.debug(`[scene] ${page.spec.key}: photographed instead (a picture could not be uploaded)`);
        this.painter.release(program);
        page.failed = sig;
        this.onDecision?.(page.spec.key, sig, false, ["picture upload"]);
        return;
      }
      const old = page.program;
      page.program = program;
      page.sigBuilt = sig;
      page.evicted = false;
      page.seen = performance.now();
      if (old) this.painter.release(old);
      this.trim(page);
      this.publish();
      this.draw();
      setPageStatus(page.spec.key, "ready");
      this.onDecision?.(page.spec.key, sig, true, []);
      console.debug(
        `[scene] ${page.spec.key}: ${scene.ops.length} ops (${scene.ops.filter((o) => o.t === "text").length} text lines, ${scene.ops.filter((o) => o.t === "image").length} pictures) in ${Math.round(performance.now() - started)}ms, text atlas ${program.base ? `${program.base.tier}x ${program.base.width}x${program.base.height}` : "none"}, ${(program.bytes / 1048576).toFixed(0)}MB ${scene.notes.join("; ")}`,
      );
    } catch (error) {
      page.failed = sig;
      this.onDecision?.(page.spec.key, sig, false, ["extraction failed"]);
      console.warn(`scene extraction failed for ${page.spec.key}:`, error);
      console.debug(`scene failed ${page.spec.key}: ${String(error)} ${(error as Error)?.stack?.slice(0, 300) ?? ""}`);
    }
  }
}
