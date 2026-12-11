/**
 * Named sizes for everything that is not a device: a slide, a printed page, a social post, an ad. A page can say one by name
 * (`<meta name="kanvas:size" content="a4">`) or by its numbers (`1080x1350`); the menu in the frame's bar lists the same ones.
 */

export type SizeGroup = "presentation" | "document" | "social" | "ads";

export interface SizePreset {
  id: string;
  group: SizeGroup;
  label: string;
  width: number;
  height: number;
}

export const SIZE_GROUPS: { id: SizeGroup; label: string }[] = [
  { id: "presentation", label: "Presentation" },
  { id: "document", label: "Document" },
  { id: "social", label: "Social media" },
  { id: "ads", label: "Ads" },
];

export const SIZE_PRESETS: SizePreset[] = [
  { id: "slide-16-9", group: "presentation", label: "Slide 16:9", width: 1920, height: 1080 },
  { id: "slide-16-9-hd", group: "presentation", label: "Slide 16:9 HD", width: 1280, height: 720 },
  { id: "slide-4-3", group: "presentation", label: "Slide 4:3", width: 1024, height: 768 },
  { id: "slide-16-10", group: "presentation", label: "Slide 16:10", width: 1440, height: 900 },
  { id: "a4", group: "document", label: "A4", width: 794, height: 1123 },
  { id: "a4-landscape", group: "document", label: "A4 landscape", width: 1123, height: 794 },
  { id: "a5", group: "document", label: "A5", width: 559, height: 794 },
  { id: "letter", group: "document", label: "US Letter", width: 816, height: 1056 },
  { id: "instagram-post", group: "social", label: "Instagram Post", width: 1080, height: 1080 },
  { id: "instagram-portrait", group: "social", label: "Instagram Portrait", width: 1080, height: 1350 },
  { id: "instagram-story", group: "social", label: "Instagram Story", width: 1080, height: 1920 },
  { id: "x-post", group: "social", label: "X / Twitter Post", width: 1600, height: 900 },
  { id: "linkedin-og", group: "social", label: "LinkedIn / OG Banner", width: 1200, height: 628 },
  { id: "youtube-thumbnail", group: "social", label: "YouTube Thumbnail", width: 1280, height: 720 },
  { id: "leaderboard", group: "ads", label: "Leaderboard", width: 728, height: 90 },
  { id: "medium-rectangle", group: "ads", label: "Medium Rectangle", width: 300, height: 250 },
  { id: "skyscraper", group: "ads", label: "Wide Skyscraper", width: 160, height: 600 },
  { id: "billboard", group: "ads", label: "Billboard", width: 970, height: 250 },
];

const byId = new Map(SIZE_PRESETS.map((preset) => [preset.id, preset]));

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

/** The preset a size is, if it is one. */
export const presetOfSize = (width: number, height: number) => SIZE_PRESETS.find((item) => item.width === width && item.height === height);

/** The group a size belongs to: a preset's own, else guessed from its shape. */
export function groupOfSize(width: number, height: number): SizeGroup {
  const known = presetOfSize(width, height);
  if (known) return known.group;
  const ratio = width / height;
  if (Math.abs(ratio - 1 / Math.SQRT2) < 0.06 || Math.abs(ratio - Math.SQRT2) < 0.06 || Math.abs(ratio - 8.5 / 11) < 0.05 || Math.abs(ratio - 11 / 8.5) < 0.05) {
    return width <= 1200 ? "document" : "presentation";
  }
  if (width >= 1200 && Math.abs(ratio - 16 / 9) < 0.08) return "presentation";
  if (width <= 1000 && height <= 300) return "ads";
  return "social";
}
