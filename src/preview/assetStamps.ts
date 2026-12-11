/**
 * What a page's cached picture must also depend on besides its html: the local files it refers to (a stylesheet, an image, a script,
 * a font) and, when the user asks for it, a "refresh" counter. The cache names a picture after the html, so without this a page
 * whose image or stylesheet changed on disk would keep its old picture. Only files inside the project are looked at (the web is
 * left alone on purpose: a CDN changing under a page should not repaint the whole canvas by itself; "Refresh page pictures" does it).
 */

import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const LOCAL = /^(?!(?:[a-z][a-z0-9+.-]*:|\/\/|#))/i;

/** Project-relative paths of the files a page's html refers to, other than other pages (links between pages are the flow, not assets). */
export function assetRefs(html: string): string[] {
  const found = new Set<string>();
  const add = (raw: string | undefined) => {
    const value = raw?.trim();
    if (!value || !LOCAL.test(value)) return;
    const path = value.replace(/[?#].*$/, "").replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
    if (!path || /\.html?$/i.test(path) || path.startsWith("../")) return;
    found.add(path);
  };
  for (const tag of html.matchAll(/<(img|script|source|video|audio|link|image|use|embed|object)\b[^>]*>/gi)) {
    for (const attribute of tag[0].matchAll(/\b(?:src|href|poster|data|xlink:href)\s*=\s*["']([^"']*)["']/gi)) add(attribute[1]);
    for (const set of tag[0].matchAll(/\bsrcset\s*=\s*["']([^"']*)["']/gi)) for (const part of set[1].split(",")) add(part.trim().split(/\s+/)[0]);
  }
  for (const url of html.matchAll(/url\(\s*["']?([^"')]+?)["']?\s*\)/gi)) add(url[1]);
  return [...found].sort().slice(0, 100);
}

const nonceKey = (dir: string) => `kanvas.refresh:${dir}`;
const readNonce = (dir: string) => {
  try {
    return localStorage.getItem(nonceKey(dir)) ?? "";
  } catch {
    return "";
  }
};

interface PageInput {
  key: string;
  page?: string;
}

/**
 * The stamp of each page: what its local files looked like when last checked, plus the project's refresh counter. A page with no
 * local files has a stamp at once; one that has some gets it after one call to the app (its key is absent until then, so nothing is
 * photographed under a name that is about to change). Checked again when the pages' html changes, when the window comes back to
 * the front, when `recheck` is called (the agent just finished) and on a manual refresh.
 */
export function useAssetStamps(dir: string | undefined, pages: PageInput[], htmls: Record<string, string>) {
  const [nonce, setNonce] = useState(() => (dir ? readNonce(dir) : ""));
  const [files, setFiles] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);
  useEffect(() => setNonce(dir ? readNonce(dir) : ""), [dir]);

  const refs = useMemo(() => {
    const byKey = new Map<string, string[]>();
    for (const page of pages) byKey.set(page.key, page.page && htmls[page.page] !== undefined ? assetRefs(htmls[page.page]) : []);
    return byKey;
  }, [pages, htmls]);
  const wanted = useMemo(() => [...new Set([...refs.values()].flat())].sort(), [refs]);
  const wantedKey = wanted.join("\n");
  const latest = useRef(wanted);
  latest.current = wanted;

  useEffect(() => {
    if (!dir || !isTauri() || latest.current.length === 0) return;
    let cancelled = false;
    void invoke<string[]>("project_asset_stamps", { projectDir: dir, paths: latest.current })
      .then((stamps) => {
        if (cancelled) return;
        const next: Record<string, string> = {};
        latest.current.forEach((path, index) => (next[path] = stamps[index] ?? ""));
        setFiles((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      })
      .catch(() => {
        if (!cancelled) setFiles((prev) => (Object.keys(prev).length ? {} : prev));
      });
    return () => {
      cancelled = true;
    };
  }, [dir, wantedKey, tick]);

  useEffect(() => {
    const onFocus = () => setTick((n) => n + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const stamps = useMemo(() => {
    const out: Record<string, string> = {};
    const suffix = nonce ? `r${nonce}` : "";
    for (const [key, list] of refs) {
      // Wait for the files' stamps (in Tauri); outside the app there is nothing to wait for.
      if (list.length > 0 && isTauri() && list.some((path) => files[path] === undefined)) continue;
      const parts = list.map((path) => `${path}=${files[path] ?? ""}`);
      out[key] = [...parts, suffix].filter(Boolean).join(",");
    }
    return out;
  }, [refs, files, nonce]);

  /** Look at the files again now (the agent has just finished). */
  const recheck = useCallback(() => setTick((n) => n + 1), []);
  /** Photograph every page of this project again, whatever the cache says. */
  const refresh = useCallback(() => {
    if (!dir) return;
    const value = String(Date.now());
    try {
      localStorage.setItem(nonceKey(dir), value);
    } catch {
      /* the counter just will not survive a restart */
    }
    setNonce(value);
  }, [dir]);

  return { stamps, recheck, refresh };
}
