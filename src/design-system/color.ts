import type { ScaleStep } from "./types";

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function hexToRgb(hex: string): Rgb {
  const h = hex.replace("#", "");
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const part = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

/** Parses #rgb, #rrggbb, #rrggbbaa, rgb() and rgba(). Returns null for anything else. */
export function parseColor(input: string): { hex: string; alpha: number } | null {
  const value = input.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(value);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    const alpha = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { hex: `#${h.slice(0, 6)}`.toUpperCase(), alpha };
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value);
  if (rgb) {
    const a = rgb[4] === undefined ? 1 : rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
    return { hex: rgbToHex({ r: +rgb[1], g: +rgb[2], b: +rgb[3] }), alpha: a };
  }
  return null;
}

export function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

export function hslOf(hex: string) {
  return rgbToHsl(hexToRgb(hex));
}

/** Linear mix: t = 0 returns `a`, t = 1 returns `b`. */
export function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex({
    r: x.r + (y.r - x.r) * t,
    g: x.g + (y.g - x.g) * t,
    b: x.b + (y.b - x.b) * t,
  });
}

export function isNeutral(hex: string): boolean {
  return hslOf(hex).s < 0.14;
}

export function hueDistance(a: string, b: string): number {
  const d = Math.abs(hslOf(a).h - hslOf(b).h);
  return Math.min(d, 360 - d);
}

/** Black or white, whichever reads better on `hex`. */
export function readableOn(hex: string): "#000000" | "#FFFFFF" {
  const { r, g, b } = hexToRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.58 ? "#000000" : "#FFFFFF";
}

const TINTS = [0.92, 0.82, 0.65, 0.45, 0.25];
const SHADES = [0.12, 0.3, 0.5, 0.7, 0.85];
export const SCALE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

/** Eleven-step scale: five tints, the base at 500, five shades. */
export function buildScale(base: string): ScaleStep[] {
  const values = [
    ...TINTS.map((t) => mix(base, "#FFFFFF", t)),
    base,
    ...SHADES.map((t) => mix(base, "#000000", t)),
  ];
  return SCALE_STEPS.map((step, i) => ({ step, hex: values[i] }));
}
