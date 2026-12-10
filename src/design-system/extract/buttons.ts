import type { ButtonSample, ButtonVariant } from "../types";
import type { Source } from "./source";

const MAX_SAMPLES = 6;

function variantOf(classes: string[], style: string): ButtonVariant {
  const filled = classes.some((c) => /^bg-(?!transparent)/.test(c.slice(c.lastIndexOf(":") + 1)));
  if (filled || /background(-color)?:\s*(?!transparent|none)/i.test(style)) return "filled";
  if (classes.some((c) => /^border(-|$)/.test(c)) || /border:/i.test(style)) return "outline";
  return "ghost";
}

function looksLikeButton(el: Element, classes: string[]): boolean {
  if (el.tagName === "BUTTON" || el.getAttribute("role") === "button") return true;
  const padded = classes.some((c) => /^(px|py)-/.test(c));
  const surfaced = classes.some((c) => /^(bg-|border)/.test(c)) || /\bbtn\b/.test(classes.join(" "));
  return el.tagName === "A" && padded && surfaced;
}

function cleanHtml(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  if (clone.hasAttribute("href")) clone.setAttribute("href", "#");
  clone.removeAttribute("onclick");
  return clone.outerHTML;
}

export function extractButtons(source: Source): { samples: ButtonSample[]; total: number } {
  const seen = new Set<string>();
  const samples: ButtonSample[] = [];
  let total = 0;
  for (const el of source.doc.querySelectorAll("button, a, [role=button]")) {
    const classes = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
    if (!looksLikeButton(el, classes)) continue;
    const label = (el.textContent ?? "").replace(/\s+/g, " ").trim() || el.getAttribute("aria-label") || "Icon button";
    const key = `${label}|${classes.join(" ")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    total += 1;
    if (samples.length < MAX_SAMPLES) {
      samples.push({ label, variant: variantOf(classes, el.getAttribute("style") ?? ""), html: cleanHtml(el) });
    }
  }
  return { samples, total };
}
