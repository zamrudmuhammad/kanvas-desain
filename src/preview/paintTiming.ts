/**
 * Time the canvas spends in `paint` (transform write plus every camera listener) per frame. The debug panel reads and resets
 * it on each log sample. It lives in its own file so the panel's module only exports a component and keeps Fast Refresh.
 */
export const paintTiming = { sum: 0, max: 0, count: 0 };

/** What the page layer holds on the GPU: set by `PageEngine`, read by the debug panel. */
export const pageStats = { bytes: 0, pictures: 0, tiles: 0, sceneBytes: 0, scenes: 0 };

/**
 * How the Design canvas draws pages: "auto" (read from the DOM and drawn in WebGL, a page photographed instead when it uses CSS
 * the reader cannot draw), "snapshot" (always photographed by the native side) or "scene" (always read from the DOM).
 */
export type PagesMode = "auto" | "snapshot" | "scene";
export const pagesMode = (): PagesMode => {
  const value = localStorage.getItem("kanvas.pages");
  return value === "snapshot" || value === "scene" ? value : "auto";
};

/** Development aid: writes to the app's log file (Rust `js_log`). */
export const devLog = (message: string) => {
  void import("@tauri-apps/api/core").then(({ invoke }) => invoke("js_log", { message }).catch(() => {}));
};

/** What each page on the Design canvas is waiting for: nothing drawn yet, detail still being baked, or all done. */
export type PageStatus = "loading" | "detail" | "ready";
const statuses = new Map<string, PageStatus>();
let statusVersion = 0;
const statusListeners = new Set<() => void>();

export function setPageStatus(key: string, status: PageStatus | null) {
  if (status === null ? !statuses.has(key) : statuses.get(key) === status) return;
  if (status === null) statuses.delete(key);
  else statuses.set(key, status);
  statusVersion++;
  statusListeners.forEach((listener) => listener());
}

export const pageStatusOf = (key: string): PageStatus | undefined => statuses.get(key);
export const subscribePageStatus = (listener: () => void) => {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
};
export const pageStatusVersion = () => statusVersion;

