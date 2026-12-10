import type { TypeSpec, Typography } from "../types";
import { unique, type Source } from "./source";

const GENERIC = /^(sans-serif|serif|monospace|system-ui|-apple-system|inherit|ui-sans-serif|ui-serif|ui-monospace|blinkmacsystemfont)$/i;

const TW_SIZE: Record<string, number> = {
  xs: 12, sm: 14, base: 16, lg: 18, xl: 20, "2xl": 24, "3xl": 30, "4xl": 36,
  "5xl": 48, "6xl": 60, "7xl": 72, "8xl": 96, "9xl": 128,
};
const TW_WEIGHT: Record<string, number> = {
  thin: 100, extralight: 200, light: 300, normal: 400, medium: 500,
  semibold: 600, bold: 700, extrabold: 800, black: 900,
};
const TW_TRACKING: Record<string, string> = {
  tighter: "-0.05em", tight: "-0.025em", normal: "0em", wide: "0.025em", wider: "0.05em", widest: "0.1em",
};
const TW_LEADING: Record<string, string> = {
  none: "1", tight: "1.25", snug: "1.375", normal: "1.5", relaxed: "1.625", loose: "2",
};

function firstFamily(value: string): string | null {
  for (const part of value.split(",")) {
    const name = part.trim().replace(/^['"]|['"]$/g, "");
    if (name && !GENERIC.test(name)) return name;
  }
  return null;
}

function readFonts(source: Source): string[] {
  const found: string[] = [];
  const gf = /family=([A-Za-z0-9+]+)/g;
  let m: RegExpExecArray | null;
  while ((m = gf.exec(source.html)) !== null) found.push(m[1].replace(/\+/g, " "));
  for (const decl of source.decls) {
    if (decl.prop === "font-family") {
      const name = firstFamily(decl.value);
      if (name) found.push(name);
    }
  }
  const arbitrary = /font-\['?([A-Za-z0-9 _-]+)'?\]/g;
  while ((m = arbitrary.exec(source.html)) !== null) found.push(m[1].replace(/_/g, " "));
  return unique(found).slice(0, 4);
}

function familyForSelector(source: Source, selector: RegExp): string | null {
  for (const rule of source.rules) {
    if (!selector.test(rule.selector)) continue;
    const decl = rule.decls.find((d) => d.prop === "font-family");
    const name = decl ? firstFamily(decl.value) : null;
    if (name) return name;
  }
  return null;
}

/** A unitless line-height multiplies the font size; report it in px so specs read like `72px / 500 / 72px`. */
function resolveLeading(value: string | null, sizePx: number | null): string | null {
  if (value === null || sizePx === null || !/^[\d.]+$/.test(value)) return value;
  return `${Math.round(parseFloat(value) * sizePx * 100) / 100}px`;
}

/** Reads size/weight/leading/tracking from the classes of the first matching element, then CSS rules. */
function specFor(source: Source, tagSelector: string, rule: RegExp, family: string): TypeSpec {
  const el = source.doc.querySelector(tagSelector);
  const tokens = (el?.getAttribute("class") ?? "").split(/\s+/);
  const fromRule = new Map<string, string>();
  for (const r of source.rules) {
    if (rule.test(r.selector)) for (const d of r.decls) fromRule.set(d.prop, d.value);
  }

  let size = 0;
  let weight: number | null = null;
  let leading: string | null = null;
  let tracking: string | null = null;
  for (const token of tokens) {
    const u = token.slice(token.lastIndexOf(":") + 1);
    const text = /^text-(xs|sm|base|lg|xl|[2-9]xl)$/.exec(u);
    if (text) size = Math.max(size, TW_SIZE[text[1]]);
    const arb = /^text-\[(\d+(?:\.\d+)?)px\]$/.exec(u);
    if (arb) size = Math.max(size, parseFloat(arb[1]));
    const w = /^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/.exec(u);
    if (w) weight = TW_WEIGHT[w[1]];
    const lead = /^leading-(none|tight|snug|normal|relaxed|loose)$/.exec(u);
    if (lead) leading = TW_LEADING[lead[1]];
    const track = /^tracking-(tighter|tight|normal|wide|wider|widest)$/.exec(u);
    if (track) tracking = TW_TRACKING[track[1]];
  }

  const css = (prop: string) => fromRule.get(prop) ?? null;
  const sizeCss = css("font-size");
  const weightCss = css("font-weight");
  const sizePx = size > 0 ? size : sizeCss && /^[\d.]+px$/.test(sizeCss) ? parseFloat(sizeCss) : null;
  const rawLeading = leading ?? css("line-height");
  return {
    family,
    size: size > 0 ? `${size}px` : sizeCss,
    weight: weight ?? (weightCss && /^\d+$/.test(weightCss) ? parseInt(weightCss, 10) : null),
    lineHeight: resolveLeading(rawLeading, sizePx),
    letterSpacing: tracking ?? css("letter-spacing"),
  };
}

export function extractTypography(source: Source): Typography {
  const fonts = readFonts(source);
  const headingFamily = familyForSelector(source, /\bh[1-3]\b|heading|display/i) ?? fonts[0] ?? "Inter";
  const bodyFamily = familyForSelector(source, /\b(body|html|p)\b|^\*/i) ?? fonts[1] ?? fonts[0] ?? "Inter";
  return {
    heading: specFor(source, "h1, h2", /\bh[1-2]\b/i, headingFamily),
    body: specFor(source, "p", /\b(body|p)\b/i, bodyFamily),
    fonts: fonts.length > 0 ? fonts : ["Inter"],
  };
}
