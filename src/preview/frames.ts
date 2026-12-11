export interface Preset {
  id: string;
  label: string;
  width: number;
  height: number;
}

/** Sizes for live web pages. */
export const WEB_PRESETS: Preset[] = [
  { id: "desktop", label: "Desktop 1440×900", width: 1440, height: 900 },
  { id: "mobile", label: "Mobile 390×844", width: 390, height: 844 },
];

/** Sizes for static design work: HTML/CSS slides, posts and print pages. */
export const DESIGN_PRESETS: Preset[] = [
  { id: "ig-portrait", label: "Instagram 4:5 1080×1350", width: 1080, height: 1350 },
  { id: "square", label: "Persegi 1:1 1080×1080", width: 1080, height: 1080 },
  { id: "slide", label: "Slide 16:9 1920×1080", width: 1920, height: 1080 },
  { id: "a4", label: "A4 794×1123", width: 794, height: 1123 },
];

const ALL_PRESETS = [...WEB_PRESETS, ...DESIGN_PRESETS];

/**
 * The widths an HTML page can have on the Design canvas: four devices, nothing in between. The height is never chosen: it is
 * the page's own, measured at that width (see pageHeights.ts).
 */
export interface DesignDevice {
  id: string;
  label: string;
  width: number;
}

export const DESIGN_DEVICES: DesignDevice[] = [
  { id: "desktop", label: "Desktop", width: 1440 },
  { id: "laptop", label: "MacBook", width: 1280 },
  { id: "tablet", label: "Tablet", width: 768 },
  { id: "mobile", label: "Mobile", width: 390 },
];

/** The device whose width is nearest to `width` (a page that was sized by hand before keeps its nearest device). */
export function deviceOfWidth(width: number): DesignDevice {
  return DESIGN_DEVICES.reduce((best, device) => (Math.abs(device.width - width) < Math.abs(best.width - width) ? device : best));
}

export function presetOf(id: string): Preset {
  return ALL_PRESETS.find((item) => item.id === id) ?? WEB_PRESETS[0];
}

export interface UrlFrame {
  id: string;
  url: string;
  preset: string;
}

/** Canvas state per project, kept on this machine: live URL frames and the size of each design page. */
export interface FrameStore {
  urls: UrlFrame[];
  presets: Record<string, string>;
  /** Position and size a frame has in Design mode, keyed by frame key. Live Web ignores it. */
  design?: Record<string, DesignBox>;
}

export interface DesignBox {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export const EMPTY_STORE: FrameStore = { urls: [], presets: {} };

const STORAGE_KEY = "kanvas.frames.v1";

function readAll(): Record<string, FrameStore> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, FrameStore>) : {};
  } catch {
    return {};
  }
}

export function loadFrames(projectDir: string): FrameStore {
  return readAll()[projectDir] ?? EMPTY_STORE;
}

export function saveFrames(projectDir: string, store: FrameStore): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readAll(), [projectDir]: store }));
}

/** Adds http:// when the user types a bare host such as localhost:7020. */
export function normalizeUrl(input: string): string {
  const value = input.trim();
  if (value === "") return "";
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`;
}

export interface PlacedFrame {
  /** `page:<file>` for design pages, `url:<id>` for live URL frames. */
  key: string;
  kind: "design" | "url";
  page?: string;
  url?: UrlFrame;
  preset: Preset;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const GAP = 96;

interface Entry {
  key: string;
  kind: "design" | "url";
  page?: string;
  url?: UrlFrame;
  presetId: string;
}

/** One row on the canvas: design pages first, then live URL frames. */
export function layoutFrames(pages: string[], store: FrameStore): PlacedFrame[] {
  const entries: Entry[] = [
    ...pages.map((page) => ({
      key: `page:${page}`,
      kind: "design" as const,
      page,
      presetId: store.presets[page] ?? "desktop",
    })),
    ...store.urls.map((url) => ({
      key: `url:${url.id}`,
      kind: "url" as const,
      url,
      presetId: url.preset,
    })),
  ];
  let x = 0;
  return entries.map((entry) => {
    const preset = presetOf(entry.presetId);
    const placed: PlacedFrame = {
      key: entry.key,
      kind: entry.kind,
      page: entry.page,
      url: entry.url,
      preset,
      x,
      y: 0,
      width: preset.width,
      height: preset.height,
    };
    x += preset.width + GAP;
    return placed;
  });
}

/**
 * Applies the Design-mode position and device width the user gave each page. The height is the page's own (`heights`, measured
 * at that width); until it is measured the preset's height stands in.
 */
export function applyDesignBoxes(
  items: PlacedFrame[],
  boxes: Record<string, DesignBox> | undefined,
  heights?: Record<string, number>,
): PlacedFrame[] {
  return items.map((item) => {
    const box = boxes?.[item.key];
    const width = deviceOfWidth(box?.width ?? item.width).width;
    return {
      ...item,
      x: box?.x ?? item.x,
      y: box?.y ?? item.y,
      width,
      height: heights?.[item.key] ?? item.height,
    };
  });
}
