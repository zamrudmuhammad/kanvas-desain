import type { Spacing } from "../types";
import { bump, toPx, topKeys, type Source } from "./source";

const TW_BOX = /^-?(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y|space-x|space-y)-(\d+(?:\.\d+)?|px|\[[^\]]+\])$/;
const TW_GAP = /^(?:gap|gap-x|gap-y|space-x|space-y)-(\d+(?:\.\d+)?|px|\[[^\]]+\])$/;
const TW_PAD = /^p-(\d+(?:\.\d+)?|px|\[[^\]]+\])$/;

function twToPx(raw: string): number | null {
  if (raw === "px") return 1;
  if (raw.startsWith("[")) return toPx(raw.slice(1, -1));
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n * 4 : null;
}

function pickBase(values: number[]): number {
  if (values.length >= 3 && values.every((v) => v % 8 === 0)) return 8;
  const fours = values.filter((v) => v % 4 === 0).length;
  if (values.length > 0 && fours / values.length >= 0.7) return 4;
  return 2;
}

export function extractSpacing(source: Source): Spacing {
  const all = new Map<number, number>();
  const gaps = new Map<number, number>();
  const padding = new Map<number, number>();

  for (const [token, count] of source.classCounts) {
    const u = token.slice(token.lastIndexOf(":") + 1).replace(/^!/, "");
    const box = TW_BOX.exec(u);
    if (box) {
      const px = twToPx(box[1]);
      if (px && px > 0) bump(all, px, count);
    }
    const gap = TW_GAP.exec(u);
    if (gap) {
      const px = twToPx(gap[1]);
      if (px && px > 0) bump(gaps, px, count);
    }
  }

  for (const el of source.doc.querySelectorAll("[class*='rounded']")) {
    for (const token of (el.getAttribute("class") ?? "").split(/\s+/)) {
      const pad = TW_PAD.exec(token);
      const px = pad ? twToPx(pad[1]) : null;
      if (px && px > 0) bump(padding, px);
    }
  }

  for (const decl of source.decls) {
    if (!/^(padding|margin|gap|row-gap|column-gap)(-|$)/.test(decl.prop)) continue;
    for (const part of decl.value.split(/\s+/)) {
      const px = toPx(part);
      if (px && px > 0) {
        bump(all, px);
        if (decl.prop.includes("gap")) bump(gaps, px);
        if (decl.prop === "padding") bump(padding, px);
      }
    }
  }

  const scale = topKeys(all, 8).sort((a, b) => a - b);
  return {
    base: pickBase(scale),
    scale,
    gaps: topKeys(gaps, 4).sort((a, b) => a - b),
    cardPadding: topKeys(padding, 1)[0] ?? null,
  };
}
