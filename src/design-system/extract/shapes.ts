import type { Shapes } from "../types";
import { bump, toPx, topKeys, type Source } from "./source";

const TW_RADIUS: Record<string, number> = {
  none: 0, sm: 2, "": 4, md: 6, lg: 8, xl: 12, "2xl": 16, "3xl": 24, full: 9999,
};

export function extractShapes(source: Source): Shapes {
  const counts = new Map<number, number>();
  for (const [token, count] of source.classCounts) {
    const u = token.slice(token.lastIndexOf(":") + 1);
    const named = /^rounded(?:-(?:[trbl]|tl|tr|bl|br|s|e|ss|se|es|ee))?(?:-(none|sm|md|lg|xl|2xl|3xl|full))?$/.exec(u);
    if (named) {
      const px = TW_RADIUS[named[1] ?? ""];
      if (px !== undefined) bump(counts, px, count);
      continue;
    }
    const arb = /^rounded(?:-[a-z]{1,2})?-\[([^\]]+)\]$/.exec(u);
    const px = arb ? toPx(arb[1]) : null;
    if (px !== null) bump(counts, px, count);
  }
  for (const decl of source.decls) {
    if (!/^border(-[a-z]+)*-radius$/.test(decl.prop)) continue;
    for (const part of decl.value.split(/\s+/)) {
      const px = part === "50%" ? 9999 : toPx(part);
      if (px !== null) bump(counts, px);
    }
  }
  counts.delete(0);
  const radii = topKeys(counts, 4).sort((a, b) => a - b);
  const pill = (n: number) => n >= 9999;
  const primary = topKeys(counts, 8).find((n) => !pill(n)) ?? radii[0] ?? null;
  return { radii, primary };
}
