/**
 * The real height of an HTML page at a given width: its content, not a fixed frame. The page is laid out in a hidden
 * iframe of that width (so media queries and wrapping are the ones a visitor at that width gets) and the document's own
 * height is read once everything has loaded. Results are kept per html and width.
 */

import { useEffect, useRef, useState } from "react";
import { prepareFrameHtml } from "./motion";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};

const MIN_HEIGHT = 200;
/** The height of the viewport the page is laid out in: what `100vh` means to it. */
const VIEWPORT = 900;

const measured = new Map<string, number>();
const keyOf = (html: string, width: number) => `${hash(html)}.${html.length}|${width}`;

/** Measures one page. */
async function measure(html: string, width: number): Promise<number> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // On screen but invisible: WebKit does not lay out or load frames it thinks nobody can see.
  frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${VIEWPORT}px;border:0;opacity:0;pointer-events:none;z-index:-1;`;
  frame.sandbox.add("allow-scripts", "allow-same-origin");
  frame.srcdoc = prepareFrameHtml(html);
  const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
  document.body.appendChild(frame);
  try {
    await Promise.race([loaded, sleep(8000)]);
    const doc = frame.contentDocument;
    if (!doc) return VIEWPORT;
    try {
      await Promise.race([doc.fonts.ready, sleep(3000)]);
    } catch {
      /* fonts are best effort */
    }
    const images = Array.from(doc.images).filter((image) => !image.complete);
    if (images.length) await Promise.race([Promise.all(images.map((image) => image.decode().catch(() => undefined))), sleep(3000)]);
    await sleep(350);
    const root = doc.documentElement;
    const height = Math.max(root.scrollHeight, doc.body?.scrollHeight ?? 0, root.offsetHeight);
    return Math.max(MIN_HEIGHT, Math.ceil(height));
  } finally {
    frame.remove();
  }
}

/** One at a time: a hidden page costs layout and decoding, and several together would stall the canvas. */
let queue: Promise<unknown> = Promise.resolve();

export function pageHeight(html: string, width: number): Promise<number> {
  const key = keyOf(html, width);
  const known = measured.get(key);
  if (known !== undefined) return Promise.resolve(known);
  const run = queue.then(async () => {
    const again = measured.get(key);
    if (again !== undefined) return again;
    const height = await measure(html, width);
    measured.set(key, height);
    return height;
  });
  queue = run.catch(() => undefined);
  return run;
}

/** The measured height of each page (by key) at its width; a page that is not measured yet is simply absent. */
export function usePageHeights(
  pages: { key: string; page?: string; width: number }[],
  htmls: Record<string, string>,
): Record<string, number> {
  const [heights, setHeights] = useState<Record<string, number>>({});
  const wanted = useRef("");
  const signature = pages.map((p) => `${p.key}:${p.width}:${p.page ? keyOf(htmls[p.page] ?? "", p.width) : ""}`).join("|");

  useEffect(() => {
    wanted.current = signature;
    let cancelled = false;
    for (const item of pages) {
      const html = item.page === undefined ? undefined : htmls[item.page];
      if (html === undefined) continue;
      const known = measured.get(keyOf(html, item.width));
      if (known !== undefined) {
        setHeights((prev) => (prev[item.key] === known ? prev : { ...prev, [item.key]: known }));
        continue;
      }
      void pageHeight(html, item.width)
        .then((height) => {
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
