/**
 * Named sizes for everything that is not a device: a slide, a printed page, a social post, an ad. A page can say one by name
 * (`<meta name="kanvas:size" content="a4">`) or by its numbers (`1080x1350`); the size pickers list the same ones, grouped by
 * where the design is going: a standard ratio, a platform, a paper size, an ad slot.
 */

import type { SectionKind } from "./meta";

export type SizeGroup =
  | "standard"
  | "presentation"
  | "document"
  | "instagram"
  | "tiktok"
  | "youtube"
  | "linkedin"
  | "x"
  | "facebook"
  | "pinterest"
  | "ads";

export interface SizePreset {
  id: string;
  group: SizeGroup;
  label: string;
  /** What it is for, and so which kind of design it starts. */
  kind: SectionKind;
  /** The ratio as people say it ("9:16"), when it has one that is worth showing. */
  ratio?: string;
  width: number;
  height: number;
  /** False for sizes a page can still name but the pickers do not list. */
  listed?: boolean;
}

export const SIZE_GROUPS: { id: SizeGroup; label: string }[] = [
  { id: "standard", label: "Standard" },
  { id: "presentation", label: "Presentation" },
  { id: "document", label: "Document" },
  { id: "instagram", label: "Instagram" },
  { id: "tiktok", label: "TikTok" },
  { id: "youtube", label: "YouTube" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "x", label: "X" },
  { id: "facebook", label: "Facebook" },
  { id: "pinterest", label: "Pinterest" },
  { id: "ads", label: "Ads" },
];

export const SIZE_PRESETS: SizePreset[] = [
  // Presentation first: where two sizes are the same numbers, the first one is what a size is called.
  { id: "slide-16-9", group: "presentation", label: "Slide", kind: "slides", ratio: "16:9", width: 1920, height: 1080 },
  { id: "slide-16-9-hd", group: "presentation", label: "Slide HD", kind: "slides", ratio: "16:9", width: 1280, height: 720, listed: false },
  { id: "slide-4-3", group: "presentation", label: "Slide", kind: "slides", ratio: "4:3", width: 1024, height: 768, listed: false },
  { id: "slide-16-10", group: "presentation", label: "Slide", kind: "slides", ratio: "16:10", width: 1440, height: 900, listed: false },
  { id: "a4", group: "document", label: "A4", kind: "document", width: 794, height: 1123 },
  { id: "a4-landscape", group: "document", label: "A4 Wide", kind: "document", width: 1123, height: 794 },
  { id: "a5", group: "document", label: "A5", kind: "document", width: 559, height: 794 },
  { id: "a6", group: "document", label: "A6", kind: "document", width: 397, height: 559 },
  { id: "a3", group: "document", label: "A3", kind: "document", width: 1123, height: 1587 },
  { id: "letter", group: "document", label: "US Letter", kind: "document", width: 816, height: 1056 },
  { id: "legal", group: "document", label: "Legal", kind: "document", width: 816, height: 1344 },
  { id: "tabloid", group: "document", label: "Tabloid", kind: "document", width: 1056, height: 1632 },
  { id: "instagram-post", group: "instagram", label: "Post", kind: "social", ratio: "1:1", width: 1080, height: 1080 },
  { id: "instagram-portrait", group: "instagram", label: "Portrait", kind: "social", ratio: "4:5", width: 1080, height: 1350 },
  { id: "instagram-story", group: "instagram", label: "Reel / Story", kind: "social", ratio: "9:16", width: 1080, height: 1920 },
  { id: "tiktok-video", group: "tiktok", label: "Video", kind: "social", ratio: "9:16", width: 1080, height: 1920 },
  { id: "youtube-video", group: "youtube", label: "Video", kind: "social", ratio: "16:9", width: 1920, height: 1080 },
  { id: "youtube-thumbnail", group: "youtube", label: "Thumbnail", kind: "social", ratio: "16:9", width: 1280, height: 720 },
  { id: "youtube-short", group: "youtube", label: "Short", kind: "social", ratio: "9:16", width: 1080, height: 1920 },
  { id: "youtube-banner", group: "youtube", label: "Banner", kind: "social", ratio: "16:9", width: 2560, height: 1440 },
  { id: "linkedin-post", group: "linkedin", label: "Post", kind: "social", ratio: "1:1", width: 1200, height: 1200 },
  { id: "linkedin-og", group: "linkedin", label: "Banner", kind: "social", ratio: "1.91:1", width: 1200, height: 628 },
  { id: "x-post", group: "x", label: "Post", kind: "social", ratio: "16:9", width: 1600, height: 900 },
  { id: "facebook-post", group: "facebook", label: "Post", kind: "social", ratio: "1.91:1", width: 1200, height: 630 },
  { id: "facebook-story", group: "facebook", label: "Story", kind: "social", ratio: "9:16", width: 1080, height: 1920 },
  { id: "pinterest-pin", group: "pinterest", label: "Pin", kind: "social", ratio: "2:3", width: 1000, height: 1500 },
  { id: "ratio-16-9", group: "standard", label: "16:9", kind: "social", ratio: "16:9", width: 1920, height: 1080 },
  { id: "ratio-4-3", group: "standard", label: "4:3", kind: "social", ratio: "4:3", width: 1600, height: 1200 },
  { id: "ratio-3-2", group: "standard", label: "3:2", kind: "social", ratio: "3:2", width: 1500, height: 1000 },
  { id: "ratio-1-1", group: "standard", label: "1:1", kind: "social", ratio: "1:1", width: 1080, height: 1080 },
  { id: "ratio-2-3", group: "standard", label: "2:3", kind: "social", ratio: "2:3", width: 1000, height: 1500 },
  { id: "ratio-21-9", group: "standard", label: "21:9", kind: "social", ratio: "21:9", width: 2520, height: 1080 },
  { id: "leaderboard", group: "ads", label: "Leaderboard", kind: "banner", width: 728, height: 90 },
  { id: "medium-rectangle", group: "ads", label: "Medium Rect.", kind: "banner", width: 300, height: 250 },
  { id: "skyscraper", group: "ads", label: "Skyscraper", kind: "banner", width: 160, height: 600 },
  { id: "billboard", group: "ads", label: "Billboard", kind: "banner", width: 970, height: 250 },
];

const byId = new Map(SIZE_PRESETS.map((preset) => [preset.id, preset]));
export const presetById = (id: string | undefined) => (id ? byId.get(id) : undefined);

/** What a `kanvas:size` says: a preset's name, or `WIDTHxHEIGHT`. */
export function resolveSize(content: string | undefined): { width: number; height: number; preset?: SizePreset } | undefined {
  const text = content?.trim().toLowerCase();
  if (!text) return undefined;
  const preset = byId.get(text.replace(/[\s_]+/g, "-"));
  if (preset) return { width: preset.width, height: preset.height, preset };
  const match = /^(\d{2,5})\s*[x×]\s*(\d{2,5})$/.exec(text);
  if (!match) return undefined;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return { width, height, preset: SIZE_PRESETS.find((item) => item.width === width && item.height === height) };
}

/** The preset a size is, if it is one (the first of those with the same numbers). */
export const presetOfSize = (width: number, height: number) => SIZE_PRESETS.find((item) => item.width === width && item.height === height);

/** The kind of design a size is for: a preset's own, else guessed from its shape. */
export function kindOfSize(width: number, height: number): SectionKind {
  const known = presetOfSize(width, height);
  if (known) return known.kind;
  const ratio = width / height;
  if (Math.abs(ratio - 1 / Math.SQRT2) < 0.06 || Math.abs(ratio - Math.SQRT2) < 0.06 || Math.abs(ratio - 8.5 / 11) < 0.05 || Math.abs(ratio - 11 / 8.5) < 0.05) {
    return width <= 1200 ? "document" : "slides";
  }
  if (width >= 1200 && Math.abs(ratio - 16 / 9) < 0.08) return "slides";
  if (width <= 1000 && height <= 300) return "banner";
  return "social";
}
