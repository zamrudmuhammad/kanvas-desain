/**
 * Small pictures of the pages for the page rail: each is a real photograph of the page (the same hidden native web view the
 * Design canvas uses), taken once at a small size and kept on disk under a name that carries a hash of the page's html and
 * size, so an unchanged page is read back, also after a restart. They are made one at a time, and the page's own picture on
 * the canvas is never touched.
 */

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { inlineAssets } from "./assetInline";
import { prepareFrameHtml } from "./motion";
import { cacheGet, cachePut, contentKey } from "./pageCache";

/** Device pixels across a thumbnail (it is shown about half as wide, so it stays sharp on a 2x screen). */
const THUMB_PX = 220;
const QUALITY = 0.82;

export interface ThumbPage {
  key: string;
  html: string | undefined;
  width: number;
  height: number;
  stamp?: string;
}

export interface Thumb {
  url: string;
  /** The page's own width and height, for the thumbnail's proportions. */
  width: number;
  height: number;
}

const urls = new Map<string, string>();
let queue: Promise<void> = Promise.resolve();

/** One photograph at a time, so a rail of many pages never competes with the canvas for the native view. */
function inQueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** The thumbnail of one page at the width and height given (the page map asks for the size the device really shows). */
export async function thumbUrl(page: ThumbPage): Promise<string | null> {
  if (page.html === undefined) return null;
  const html = prepareFrameHtml(page.html);
  const name = `${await contentKey(html, page.width, page.height, page.stamp)}-t.jpg`;
  const known = urls.get(name);
  if (known) return known;
  return inQueue(async () => {
    const again = urls.get(name);
    if (again) return again;
    let blob = await cacheGet(name);
    if (!blob) {
      const scale = Math.max(0.1, Math.min(1, THUMB_PX / page.width));
      const buffer = await invoke<ArrayBuffer>("page_capture", {
        key: `thumb:${page.key}`,
        html: await inlineAssets(html),
        width: page.width,
        height: page.height,
        scale,
        rect: null,
        quality: QUALITY,
      });
      blob = new Blob([buffer], { type: "image/jpeg" });
      void cachePut(name, blob);
    }
    const url = URL.createObjectURL(blob);
    urls.set(name, url);
    return url;
  });
}

/**
 * A thumbnail for each page that has its html and a measured height. A page whose html or size changes gets a new one; until
 * it is ready the old one stays. Outside the desktop app (no native view) there are none, and the rail shows names alone.
 */
export function usePageThumbs(pages: ThumbPage[]): Record<string, Thumb> {
  const [thumbs, setThumbs] = useState<Record<string, Thumb>>({});
  const latest = useRef(pages);
  latest.current = pages;
  const signature = useMemo(
    () => pages.map((page) => `${page.key}:${page.width}x${page.height}:${page.html?.length ?? -1}:${page.html?.slice(-64) ?? ""}:${page.stamp ?? ""}`).join("|"),
    [pages],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (const page of latest.current) {
        if (cancelled) return;
        try {
          const url = await thumbUrl(page);
          if (cancelled || url === null) continue;
          setThumbs((prev) => (prev[page.key]?.url === url ? prev : { ...prev, [page.key]: { url, width: page.width, height: page.height } }));
        } catch {
          /* no native view here, or the page would not render: the rail shows its name alone */
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signature]);

  return thumbs;
}
