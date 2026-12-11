/**
 * The disk cache of baked pages (see `page_cache_*` in src-tauri/src/capture.rs). Names carry a hash of what was
 * photographed, so a page whose html and size have not changed is read back instead of photographed again, even after the
 * app is restarted. The cache is bounded and pruned least recently used first.
 */

import { invoke } from "@tauri-apps/api/core";

/** Changes when the way pages are photographed changes, so old files are never mistaken for new ones. */
const VERSION = "v3";
/** The most the cache may hold on disk. */
export const CACHE_MAX_BYTES = 500 * 1048576;
/** The most one version of one page may keep: past it, its detail tiles and small-scale pictures (photographed again when needed, least
 * recently used first) are dropped; its whole-page picture and thumbnail stay. A very long page cannot take the cache over, and what you
 * are looking at is the most recently used, so it is never what goes. */
export const PAGE_MAX_BYTES = 24 * 1048576;

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

const keys = new Map<string, Promise<string>>();

/** A name for this exact html at this exact size (the first 32 hex digits of its SHA-256). */
export function contentKey(html: string, width: number, height: number, stamp?: string): Promise<string> {
  // The stamp (what the page's local files look like, see assetStamps.ts) is part of the name only when there is one, so pages without
  // any keep the names they already have on disk.
  const id = `${width}x${height}${stamp ? `|${stamp}` : ""}:${html}`;
  let key = keys.get(id);
  if (!key) {
    key = crypto.subtle.digest("SHA-256", new TextEncoder().encode(id)).then((digest) => `${VERSION}-${hex(digest).slice(0, 32)}`);
    if (keys.size > 64) keys.delete(keys.keys().next().value as string);
    keys.set(id, key);
  }
  return key;
}

export async function cacheGet(name: string): Promise<Blob | null> {
  try {
    const bytes = await invoke<ArrayBuffer>("page_cache_get", { name });
    return bytes.byteLength > 0 ? new Blob([bytes], { type: name.endsWith(".jpg") ? "image/jpeg" : "image/png" }) : null;
  } catch {
    return null;
  }
}

export async function cachePut(name: string, blob: Blob): Promise<void> {
  try {
    await invoke("page_cache_put", await blob.arrayBuffer(), { headers: { "x-name": name } });
    schedulePrune();
  } catch {
    /* the cache is an optimisation: failing to write it costs a photograph next time, nothing else */
  }
}

/** An edited page's old version is no use to anyone: its files go as soon as the new version has a name. */
export function cacheForget(version: string): void {
  void invoke("page_cache_forget", { versions: [version] }).catch(() => {});
}

let pruneTimer = 0;
function schedulePrune() {
  window.clearTimeout(pruneTimer);
  pruneTimer = window.setTimeout(() => {
    void invoke("page_cache_prune", { maxBytes: CACHE_MAX_BYTES, pageBytes: PAGE_MAX_BYTES, keepPrefix: `${VERSION}-` }).catch(() => {});
  }, 5000);
}
