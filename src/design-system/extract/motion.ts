import type { Motion, MotionLevel } from "../types";
import { bump, countUtilities, topKeys, unique, type Source } from "./source";

function msOf(value: string): number | null {
  const m = /^([\d.]+)(ms|s)$/.exec(value.trim());
  if (!m) return null;
  return Math.round(parseFloat(m[1]) * (m[2] === "s" ? 1000 : 1));
}

function readDurations(source: Source): string[] {
  const counts = new Map<number, number>();
  for (const [ms, count] of countUtilities(source, /^duration-(\d+)$/)) bump(counts, parseInt(ms, 10), count);
  for (const decl of source.decls) {
    if (!/^(transition|animation)(-duration)?$/.test(decl.prop)) continue;
    for (const part of decl.value.split(/[\s,]+/)) {
      const ms = msOf(part);
      if (ms !== null && ms > 0) bump(counts, ms);
    }
  }
  return topKeys(counts, 8)
    .sort((a, b) => a - b)
    .slice(0, 4)
    .map((n) => `${n}ms`);
}

function readEasings(source: Source): string[] {
  const found: string[] = [];
  for (const key of countUtilities(source, /^ease-(linear|in|out|in-out)$/).keys()) found.push(`ease-${key}`);
  for (const decl of source.decls) {
    if (!/^(transition|animation)(-timing-function)?$/.test(decl.prop)) continue;
    const bezier = /cubic-bezier\([^)]+\)/.exec(decl.value);
    if (bezier) found.push(bezier[0]);
    const named = /\b(ease-in-out|ease-in|ease-out|ease|linear)\b/.exec(decl.value);
    if (named) found.push(named[1]);
  }
  return unique(found).slice(0, 4);
}

const HOVER_KINDS: [RegExp, string][] = [
  [/^text-/, "Text"],
  [/^bg-/, "Background"],
  [/^border-/, "Stroke"],
  [/^shadow/, "Shadow"],
  [/^scale-/, "Scale"],
  [/^-?translate-/, "Movement"],
  [/^opacity-/, "Opacity"],
];

function readHover(source: Source): string[] {
  const counts = new Map<string, number>();
  for (const [token, count] of source.classCounts) {
    const i = token.indexOf("hover:");
    if (i === -1) continue;
    const u = token.slice(i + 6);
    const kind = HOVER_KINDS.find(([re]) => re.test(u));
    if (kind) bump(counts, kind[1], count);
  }
  return topKeys(counts, 4);
}

function readScroll(source: Source): string[] {
  const out: string[] = [];
  const h = source.html;
  if (/ScrollTrigger/.test(h)) out.push("GSAP ScrollTrigger");
  else if (/gsap/i.test(h)) out.push("GSAP");
  if (/IntersectionObserver/.test(h)) out.push("Intersection reveals");
  if (/data-aos|aos\.js|aos@/i.test(h)) out.push("AOS");
  if (/parallax/i.test(h)) out.push("Parallax");
  if (/scroll-smooth|scroll-behavior:\s*smooth/i.test(h)) out.push("Smooth scroll");
  return out;
}

export function extractMotion(source: Source): Motion {
  const durations = readDurations(source);
  const easings = readEasings(source);
  const hover = readHover(source);
  const scroll = readScroll(source);
  const longest = Math.max(0, ...durations.map((d) => parseInt(d, 10)));

  let level: MotionLevel = "Minimal";
  if (durations.length > 0 || hover.length > 0) level = "Moderate";
  if (longest >= 600 || scroll.some((s) => /GSAP|AOS|Parallax/.test(s))) level = "Expressive";

  const parts: string[] = [`Motion is ${level.toLowerCase()}.`];
  if (durations.length > 0) parts.push(`Timing clusters around ${durations.join(", ")}.`);
  if (easings.length > 0) parts.push(`Easing favors ${easings.join(", ")}.`);
  if (hover.length > 0) parts.push(`Hover behavior changes ${hover.join(", ").toLowerCase()}.`);
  if (scroll.length > 0) parts.push(`Scroll choreography uses ${scroll.join(" and ")}.`);

  return { level, summary: parts.join(" "), durations, easings, hover, scroll };
}
