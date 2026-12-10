import type { IconInfo, IconSample } from "../types";
import { bump, topKeys, unique, type Source } from "./source";

const SAMPLE_LIMIT = 6;
const TREATMENT = /-(linear|bold|outline|duotone|fill|broken|solid|line)$/;

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function extractIcons(source: Source): IconInfo {
  const { doc } = source;
  const sets = new Set<string>();
  const treatments = new Map<string, number>();
  const samples: IconSample[] = [];

  for (const el of doc.querySelectorAll("iconify-icon[icon]")) {
    const name = el.getAttribute("icon") ?? "";
    const [prefix, rest = ""] = name.split(":");
    if (prefix) sets.add(title(prefix));
    const t = TREATMENT.exec(rest);
    if (t) bump(treatments, title(t[1]));
    if (!samples.some((s) => s.kind === "iconify" && s.name === name)) samples.push({ kind: "iconify", name });
  }

  for (const el of doc.querySelectorAll("[data-lucide]")) {
    sets.add("Lucide");
    const name = el.getAttribute("data-lucide") ?? "";
    if (name && !samples.some((s) => s.kind === "lucide" && s.name === name)) samples.push({ kind: "lucide", name });
  }

  if (/\bfa-(solid|regular|brands)|\bfa-[a-z-]+/.test(source.html)) sets.add("Font Awesome");

  if (samples.length === 0) {
    const svgs = [...doc.querySelectorAll("svg")].filter((svg) => (svg.outerHTML.length < 1500));
    if (svgs.length > 0) sets.add("Inline SVG");
    for (const svg of svgs) {
      if (samples.length >= SAMPLE_LIMIT) break;
      samples.push({ kind: "svg", html: svg.outerHTML });
    }
  }

  return {
    sets: unique([...sets]),
    treatment: topKeys(treatments, 1)[0] ?? null,
    samples: samples.slice(0, SAMPLE_LIMIT),
  };
}
