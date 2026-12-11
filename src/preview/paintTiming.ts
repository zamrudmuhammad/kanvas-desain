/**
 * Time the canvas spends in `paint` (transform write plus every camera listener) per frame. The debug panel reads and resets
 * it on each log sample. It lives in its own file so the panel's module only exports a component and keeps Fast Refresh.
 */
export const paintTiming = { sum: 0, max: 0, count: 0 };

/** What the page layer holds on the GPU: set by `PageEngine`, read by the debug panel. */
export const pageStats = { bytes: 0, pictures: 0, tiles: 0 };
