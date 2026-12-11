/**
 * Local images in pages. A page refers to an image of the project by a relative path (`<img src="assets/moon-app/hero/earth.jpg">`),
 * but the page is drawn from its source text (live preview, photographs for the canvas, measuring), where that path leads nowhere.
 * So, at the moment a page is drawn, each local image it names is read from the project and put in as a data URL. The page's cached
 * picture does not need to know: its name already carries what the image files looked like (see assetStamps.ts).
 */

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import { assetRefs } from "./assetStamps";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/i;
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", ico: "image/x-icon", bmp: "image/bmp" };

let root: string | undefined;
/** The folder of the project whose pages are being drawn. */
export const setAssetRoot = (dir: string | undefined) => {
  root = dir;
};

const LOCAL = /^(?!(?:[a-z][a-z0-9+.-]*:|\/\/|#))/i;
const normalise = (raw: string): string | null => {
  const value = raw.trim();
  if (!value || !LOCAL.test(value)) return null;
  const path = value.replace(/[?#].*$/, "").replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
  return path && IMAGE.test(path) && !path.startsWith("../") ? path : null;
};

const imageRefs = (html: string) => assetRefs(html).filter((path) => IMAGE.test(path));

const encode = (bytes: ArrayBuffer, mime: string) => {
  const view = new Uint8Array(bytes);
  let text = "";
  for (let i = 0; i < view.length; i += 0x8000) text += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(text)}`;
};

const cache = new Map<string, string>();

/** The page's html with every local image it names put in as a data URL (the html as it is when there are none, or outside the app). */
export async function inlineAssets(html: string): Promise<string> {
  const dir = root;
  if (!dir || !isTauri()) return html;
  const refs = imageRefs(html);
  if (refs.length === 0) return html;
  let stamps: string[] = [];
  try {
    stamps = await invoke<string[]>("project_asset_stamps", { projectDir: dir, paths: refs });
  } catch {
    return html;
  }
  const urls = new Map<string, string>();
  await Promise.all(
    refs.map(async (path, index) => {
      if (!stamps[index]) return;
      const key = `${dir}|${path}|${stamps[index]}`;
      let url = cache.get(key);
      if (!url) {
        try {
          const bytes = await invoke<ArrayBuffer>("project_asset_read", { projectDir: dir, path });
          if (bytes.byteLength > 0) url = encode(bytes, MIME[path.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream");
        } catch {
          /* the image just stays a broken one */
        }
        if (url) {
          if (cache.size >= 40) cache.delete(cache.keys().next().value as string);
          cache.set(key, url);
        }
      }
      if (url) urls.set(path, url);
    }),
  );
  if (urls.size === 0) return html;
  const swap = (raw: string) => {
    const path = normalise(raw);
    return path ? (urls.get(path) ?? raw) : raw;
  };
  let out = html.replace(/<(img|source|video|image|use|input|object)\b[^>]*>/gi, (tag) =>
    tag
      .replace(/(\b(?:src|poster|xlink:href|href|data)\s*=\s*)(["'])([^"']*)\2/gi, (_m, head: string, quote: string, value: string) => `${head}${quote}${swap(value)}${quote}`)
      .replace(/(\bsrcset\s*=\s*)(["'])([^"']*)\2/gi, (_m, head: string, quote: string, value: string) => {
        const parts = value.split(",").map((part) => {
          const [file, ...rest] = part.trim().split(/\s+/);
          return [swap(file), ...rest].join(" ");
        });
        return `${head}${quote}${parts.join(", ")}${quote}`;
      }),
  );
  out = out.replace(/url\(\s*(["']?)([^"')]+?)\1\s*\)/gi, (_m, quote: string, value: string) => `url(${quote}${swap(value)}${quote})`);
  return out;
}

/**
 * The html to draw a page with: at once when it names no local image, otherwise once its images have been put in (undefined until
 * then, so a page is never shown with broken pictures for a moment).
 */
export function useInlinedHtml(html: string | undefined): string | undefined {
  const needs = useMemo(() => (html !== undefined && isTauri() && imageRefs(html).length > 0), [html]);
  const [done, setDone] = useState<{ source: string; html: string } | null>(null);
  useEffect(() => {
    if (!needs || html === undefined) return;
    let cancelled = false;
    void inlineAssets(html).then((result) => {
      if (!cancelled) setDone({ source: html, html: result });
    });
    return () => {
      cancelled = true;
    };
  }, [needs, html]);
  if (html === undefined) return undefined;
  if (!needs) return html;
  return done && done.source === html ? done.html : undefined;
}
