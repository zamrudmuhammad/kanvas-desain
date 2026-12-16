/**
 * The real height of an HTML page at a given width: its content, not a fixed frame. The page is laid out in a hidden
 * iframe of that width (so media queries and wrapping are the ones a visitor at that width gets) and the document's own
 * height is read once everything has loaded. The same pass finds the page's links (what they say, where they go, and where
 * they are on the page), which is what the prototype arrows are drawn from. Results are kept per html and size.
 */

import { useEffect, useRef, useState } from "react";
import { inlineAssets } from "./assetInline";
import { prepareFrameHtml } from "./motion";
import { findLayoutIssues, type LayoutIssue } from "../flow/layoutCheck";
import { FIXED_KINDS, parsePageMeta, type SectionKind } from "../flow/meta";
import { kindOfSize } from "../flow/presets";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};

const MIN_HEIGHT = 200;
/** The height of the viewport the page is laid out in: what `100vh` means to it. */
const VIEWPORT = 900;

/** Something on a page that goes to another page when it is pressed. */
export interface Hotspot {
  /** The file it goes to, as written (a path relative to the project, with no query or hash); empty when it only changes the state of this page. */
  file: string;
  /** The state it asks for (a data-set-state, or the hash of a link: `orders.html#empty`). */
  state?: string;
  /** What it says. */
  label: string;
  /** Where it is on the page, in the page's own pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Part of the page's navigation (a tab bar, a header, a footer), which every page repeats. */
  nav: boolean;
}

interface Measured {
  height: number;
  spots: Hotspot[];
  /** What does not fit: text past the frame's edges, cut off by its box, wider than the screen, too small to read. */
  issues?: LayoutIssue[];
}

/** What was measured is kept between runs too: measuring is a hidden page load per page, and an unchanged page measures the same. */
const STORE = "kanvas.measured.v3";
const STORE_MAX = 400;
const measured = new Map<string, Measured>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(STORE) ?? "[]") as [string, Measured][];
    } catch {
      return [];
    }
  })(),
);
let persistTimer = 0;
function schedulePersist() {
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    try {
      // The newest ones: a Map keeps insertion order.
      localStorage.setItem(STORE, JSON.stringify([...measured].slice(-STORE_MAX)));
    } catch {
      /* it just will not be there next time */
    }
  }, 1500);
}
const keyOf = (html: string, width: number, fixedHeight?: number, stamp?: string) => `${hash(html)}.${html.length}|${width}|${fixedHeight ?? ""}${stamp ? `|${stamp}` : ""}`;

/** The file a link or a button goes to, or null when it goes anywhere else (the web, an anchor, a script). */
export function targetFile(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value || value.startsWith("#") || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value)) return null;
  const file = value.replace(/[?#].*$/, "").replace(/^(?:\.\.?\/)+/, "").replace(/^\//, "");
  return /\.html?$/i.test(file) ? file : null;
}

function inNavigation(element: Element, view: Window): boolean {
  if (element.closest("nav, header, footer, [role=navigation], [role=tablist]")) return true;
  for (let node: Element | null = element, depth = 0; node && depth < 8; node = node.parentElement, depth++) {
    const position = view.getComputedStyle(node).position;
    if (position === "fixed" || position === "sticky") return true;
  }
  return false;
}

/** Every link and button on the page that leads to another page or to another state of this one, with where it is. */
function findSpots(doc: Document): Hotspot[] {
  const view = doc.defaultView;
  if (!view) return [];
  const spots: Hotspot[] = [];
  const seen = new Set<Element>();
  const candidates = Array.from(doc.querySelectorAll("a[href], [data-go], [data-href], [onclick], [data-set-state], [data-toggle-state]"));
  for (const element of candidates) {
    if (seen.has(element)) continue;
    const onclick = element.getAttribute("onclick") ?? "";
    const own = element.getAttribute("data-set-state") ?? element.getAttribute("data-toggle-state");
    const raw =
      element.getAttribute("data-go") ??
      element.getAttribute("data-href") ??
      (element.tagName === "A" ? element.getAttribute("href") : null) ??
      /(?:location(?:\.href)?\s*=|location\.assign\(|window\.open\()\s*['"]([^'"]+)['"]/.exec(onclick)?.[1];
    let file: string | null;
    let state: string | undefined;
    if (own !== null) {
      // data-set-state / data-toggle-state: the same page, in that state.
      file = "";
      state = own.trim() || "default";
    } else if (raw?.trim().startsWith("#")) {
      // A hash that is no element's id is a state (see states.ts); one that is, is just an anchor.
      const id = decodeURIComponent(raw.trim().slice(1));
      if (!id || doc.getElementById(id)) continue;
      file = "";
      state = id;
    } else {
      file = targetFile(raw);
      const hash = raw?.includes("#") ? raw.slice(raw.indexOf("#") + 1).trim() : "";
      state = hash ? decodeURIComponent(hash) : undefined;
    }
    if (file === null) continue;
    seen.add(element);
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    const label = (element.getAttribute("aria-label") || element.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
    spots.push({ file, state, label, x: box.left, y: box.top, width: box.width, height: box.height, nav: inNavigation(element, view) });
  }
  return spots;
}

/** Settles every animation where it ends (an endless one back at rest), so a fade-up is checked where it lands, not mid-way. */
function settle(doc: Document) {
  for (const animation of doc.getAnimations()) {
    try {
      const timing = animation.effect?.getComputedTiming();
      if (timing && timing.endTime === Infinity) animation.cancel();
      else animation.finish();
    } catch {
      animation.cancel();
    }
  }
}

/** What does not fit on the page, measured at its size (see layoutCheck.ts). */
function checkLayout(doc: Document, html: string, width: number, fixedHeight?: number): LayoutIssue[] {
  try {
    settle(doc);
    const meta = parsePageMeta(html);
    const kind: SectionKind =
      fixedHeight === undefined ? (meta.kind ?? "web") : meta.kind && FIXED_KINDS.includes(meta.kind) ? meta.kind : kindOfSize(width, fixedHeight);
    return findLayoutIssues(doc, { width, height: fixedHeight, kind });
  } catch {
    return [];
  }
}

/** Measures one page. */
async function measure(html: string, width: number, fixedHeight?: number): Promise<Measured> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // On screen but invisible: WebKit does not lay out or load frames it thinks nobody can see.
  frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${fixedHeight ?? VIEWPORT}px;border:0;opacity:0;pointer-events:none;z-index:-1;`;
  frame.sandbox.add("allow-scripts", "allow-same-origin");
  frame.srcdoc = await inlineAssets(prepareFrameHtml(html));
  const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
  document.body.appendChild(frame);
  try {
    await Promise.race([loaded, sleep(8000)]);
    const doc = frame.contentDocument;
    if (!doc) return { height: fixedHeight ?? VIEWPORT, spots: [] };
    try {
      await Promise.race([doc.fonts.ready, sleep(3000)]);
    } catch {
      /* fonts are best effort */
    }
    const images = Array.from(doc.images).filter((image) => !image.complete);
    if (images.length) await Promise.race([Promise.all(images.map((image) => image.decode().catch(() => undefined))), sleep(3000)]);
    await sleep(350);
    const root = doc.documentElement;
    const content = Math.max(root.scrollHeight, doc.body?.scrollHeight ?? 0, root.offsetHeight);
    const height = fixedHeight ?? Math.max(MIN_HEIGHT, Math.ceil(content));
    // Laid out at its full height, as it is photographed, so a bar fixed to the bottom is where it is in the picture.
    frame.style.height = `${height}px`;
    await sleep(120);
    const spots = findSpots(doc);
    return { height, spots, issues: checkLayout(doc, html, width, fixedHeight) };
  } finally {
    frame.remove();
  }
}

/** One at a time: a hidden page costs layout and decoding, and several together would stall the canvas. */
let queue: Promise<unknown> = Promise.resolve();

export function pageMeasure(html: string, width: number, fixedHeight?: number, stamp?: string): Promise<Measured> {
  const key = keyOf(html, width, fixedHeight, stamp);
  const known = measured.get(key);
  if (known !== undefined) return Promise.resolve(known);
  const run = queue.then(async () => {
    const again = measured.get(key);
    if (again !== undefined) return again;
    const result = await measure(html, width, fixedHeight);
    measured.set(key, result);
    schedulePersist();
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}

/** What is already known about a page at this size, without measuring it. */
export const knownMeasure = (html: string, width: number, fixedHeight?: number, stamp?: string) => measured.get(keyOf(html, width, fixedHeight, stamp));

/** The measured height of each page (by key) at its width; a page that is not measured yet is simply absent. */
export function usePageHeights(
  pages: { key: string; page?: string; width: number; fixedHeight?: number; stamp?: string }[],
  htmls: Record<string, string>,
): Record<string, number> {
  const [heights, setHeights] = useState<Record<string, number>>({});
  const wanted = useRef("");
  const signature = pages
    .map((p) => `${p.key}:${p.width}:${p.fixedHeight ?? ""}:${p.page ? keyOf(htmls[p.page] ?? "", p.width, p.fixedHeight, p.stamp) : ""}`)
    .join("|");

  useEffect(() => {
    wanted.current = signature;
    let cancelled = false;
    for (const item of pages) {
      const html = item.page === undefined ? undefined : htmls[item.page];
      // A page whose local files are not stamped yet waits a moment: it would be measured under a name about to change.
      if (html === undefined || item.stamp === undefined) continue;
      const known = measured.get(keyOf(html, item.width, item.fixedHeight, item.stamp));
      if (known !== undefined) {
        setHeights((prev) => (prev[item.key] === known.height ? prev : { ...prev, [item.key]: known.height }));
        continue;
      }
      void pageMeasure(html, item.width, item.fixedHeight, item.stamp)
        .then(({ height }) => {
          if (cancelled) return;
          setHeights((prev) => (prev[item.key] === height ? prev : { ...prev, [item.key]: height }));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
    // `signature` says everything that matters about `pages` and `htmls`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  return heights;
}
