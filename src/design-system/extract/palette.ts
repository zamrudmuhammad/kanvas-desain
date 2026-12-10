import { buildScale, hslOf, hueDistance, isNeutral, parseColor } from "../color";
import type { ColorRole, Palette } from "../types";
import { bump, type Source } from "./source";

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
const RGB = /rgba?\(\s*\d+[\s,]+\d+[\s,]+\d+(?:\s*[,/]\s*[\d.]+%?)?\s*\)/g;

/** Opaque colors on the page ranked by how often they appear. */
export function countColors(source: Source): Map<string, number> {
  const counts = new Map<string, number>();
  const text = source.doc.head.textContent + " " + source.html;
  for (const re of [HEX, RGB]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const parsed = parseColor(m[0]);
      if (parsed && parsed.alpha >= 0.5) bump(counts, parsed.hex);
    }
  }
  return counts;
}

export function rankedColors(source: Source): string[] {
  const counts = countColors(source);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
}

function pickPalettes(ranked: string[]): Record<ColorRole, string | null> {
  const chromatic = ranked.filter((hex) => !isNeutral(hex) && hslOf(hex).l > 0.12 && hslOf(hex).l < 0.92);
  const neutrals = ranked.filter(isNeutral);
  const primary = chromatic[0] ?? null;
  const tertiary = chromatic.find((hex) => primary && hueDistance(hex, primary) > 25) ?? chromatic[1] ?? null;
  const secondary = neutrals.find((hex) => hslOf(hex).l < 0.2) ?? neutrals[0] ?? null;
  const neutral = neutrals.find((hex) => hex !== secondary) ?? neutrals[0] ?? secondary;
  return { primary, secondary, tertiary, neutral };
}

const ORDER: ColorRole[] = ["primary", "secondary", "tertiary", "neutral"];

export function extractPalettes(source: Source): Palette[] {
  const picked = pickPalettes(rankedColors(source));
  return ORDER.flatMap((role) => {
    const base = picked[role];
    return base ? [{ role, base, scale: buildScale(base) }] : [];
  });
}
