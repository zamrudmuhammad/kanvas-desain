/**
 * The type scale: a fixed set of named text styles. Every piece of text in a project uses one
 * of these styles, so what the agent reads in DESIGN.md is exactly what renders.
 *
 * Sizes, line heights and letter spacing are authored in px here and always written as rem
 * (1rem = 16px), the project's default unit.
 */
import type { DesignSystem } from "./types";

export interface TypeStyle {
  /** Token and class suffix: `--text-{id}-size`, `.text-{id}`. */
  id: string;
  label: string;
  /** Which font token the style uses. */
  font: "heading" | "body";
  weight: number;
  /** Authored in px. */
  size: number;
  line: number;
  tracking: number;
  uppercase?: boolean;
}

export const WEIGHT_NAMES: Record<number, string> = {
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "SemiBold",
  700: "Bold",
  800: "ExtraBold",
  900: "Black",
};

export const weightName = (weight: number) => WEIGHT_NAMES[weight] ?? String(weight);

/** px -> rem, no float noise (`56` -> `3.5rem`, `0.45` -> `0.0281rem`). */
export function rem(px: number): string {
  if (px === 0) return "0rem";
  return `${Number((px / 16).toFixed(4))}rem`;
}

const SCALE: Omit<TypeStyle, "weight">[] = [
  { id: "h1", label: "Headline 1", font: "heading", size: 56, line: 64, tracking: 0 },
  { id: "h2", label: "Headline 2", font: "heading", size: 48, line: 56, tracking: 0 },
  { id: "h3", label: "Headline 3", font: "heading", size: 40, line: 48, tracking: 0 },
  { id: "h4", label: "Headline 4", font: "heading", size: 32, line: 40, tracking: 0 },
  { id: "h5", label: "Headline 5", font: "heading", size: 24, line: 32, tracking: 0 },
  { id: "h6", label: "Headline 6", font: "heading", size: 18, line: 26, tracking: 0 },
  { id: "subtitle-1", label: "Subtitle 1", font: "body", size: 18, line: 26, tracking: 0 },
  { id: "subtitle-2", label: "Subtitle 2", font: "body", size: 16, line: 24, tracking: 0 },
  { id: "body-1", label: "Body 1", font: "body", size: 18, line: 26, tracking: 0 },
  { id: "body-2", label: "Body 2", font: "body", size: 16, line: 24, tracking: 0 },
  { id: "caption", label: "Caption", font: "body", size: 14, line: 22, tracking: 0.45 },
  { id: "overline", label: "Overline", font: "body", size: 12, line: 20, tracking: 2.4, uppercase: true },
];

const HEADING_IDS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const SEMIBOLD_IDS = new Set(["subtitle-1", "subtitle-2"]);

/** The scale with weights chosen for this project: headings follow the page, the rest are fixed. */
export function typeStyles(ds: DesignSystem): TypeStyle[] {
  const headingWeight = Math.min(900, Math.max(600, ds.typography.heading.weight ?? 700));
  return SCALE.map((style) => ({
    ...style,
    weight: HEADING_IDS.has(style.id) ? headingWeight : SEMIBOLD_IDS.has(style.id) ? 600 : 400,
  }));
}

export const TYPE_IDS = SCALE.map((s) => s.id);

/** Custom properties for one style. */
export function typeTokenEntries(style: TypeStyle): { name: string; value: string; usage: string }[] {
  const p = `--text-${style.id}`;
  return [
    { name: `${p}-font`, value: `var(--font-${style.font})`, usage: `${style.label} font` },
    { name: `${p}-weight`, value: String(style.weight), usage: `${style.label} weight` },
    { name: `${p}-size`, value: rem(style.size), usage: `${style.label} size` },
    { name: `${p}-line`, value: rem(style.line), usage: `${style.label} line height` },
    { name: `${p}-tracking`, value: rem(style.tracking), usage: `${style.label} letter spacing` },
  ];
}

/** One utility class per style, written only with the style's tokens. */
export function typeClassesCss(): string {
  return SCALE.map((s) => {
    const p = `--text-${s.id}`;
    return `.text-${s.id} { font-family: var(${p}-font); font-weight: var(${p}-weight); font-size: var(${p}-size); line-height: var(${p}-line); letter-spacing: var(${p}-tracking);${
      s.uppercase ? " text-transform: uppercase;" : ""
    } }`;
  }).join("\n");
}
