import { parseColor } from "../color";
import type { PageHead } from "../types";

export interface Decl {
  prop: string;
  value: string;
}

export interface CssRule {
  selector: string;
  decls: Decl[];
}

/** A parsed view of one HTML page that every extractor reads from. */
export interface Source {
  html: string;
  doc: Document;
  rules: CssRule[];
  decls: Decl[];
  /** Every class token on the page with its usage count, variants included (`hover:bg-white`). */
  classCounts: Map<string, number>;
}

const PX_PER_REM = 16;

function parseDecls(block: string): Decl[] {
  const out: Decl[] = [];
  const re = /([a-z-]+)\s*:\s*([^;]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) out.push({ prop: m[1].toLowerCase(), value: m[2].trim() });
  return out;
}

export function readSource(html: string): Source {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const css = [...doc.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");

  const rules: CssRule[] = [];
  const ruleRe = /([^{}@]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = ruleRe.exec(css)) !== null) {
    rules.push({ selector: m[1].trim(), decls: parseDecls(m[2]) });
  }

  const decls = rules.flatMap((rule) => rule.decls);
  for (const el of doc.querySelectorAll("[style]")) {
    decls.push(...parseDecls(el.getAttribute("style") ?? ""));
  }

  const classCounts = new Map<string, number>();
  for (const el of doc.querySelectorAll("[class]")) {
    const raw = el.getAttribute("class") ?? "";
    for (const token of raw.split(/\s+/)) {
      if (token) classCounts.set(token, (classCounts.get(token) ?? 0) + 1);
    }
  }

  return { html, doc, rules, decls, classCounts };
}

/** Drops responsive/state variants: `md:hover:p-4` becomes `p-4`. */
export function utilityOf(token: string): string {
  const cut = token.lastIndexOf(":");
  const base = cut === -1 ? token : token.slice(cut + 1);
  return base.replace(/^!/, "");
}

/** Counts class utilities (variants stripped) that match, keyed by the first capture group. */
export function countUtilities(source: Source, pattern: RegExp): Map<string, number> {
  const out = new Map<string, number>();
  for (const [token, count] of source.classCounts) {
    const m = pattern.exec(utilityOf(token));
    if (m) {
      const key = m[1] ?? m[0];
      out.set(key, (out.get(key) ?? 0) + count);
    }
  }
  return out;
}

export function topKeys<K>(counts: Map<K, number>, limit: number): K[] {
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k]) => k);
}

export function bump<K>(counts: Map<K, number>, key: K, by = 1): void {
  counts.set(key, (counts.get(key) ?? 0) + by);
}

/** Converts a CSS length to px. Handles px, rem and em; returns null otherwise. */
export function toPx(value: string): number | null {
  const m = /^(-?\d*\.?\d+)(px|rem|em)?$/.exec(value.trim());
  if (!m) return null;
  const n = parseFloat(m[1]);
  return m[2] === "rem" || m[2] === "em" ? n * PX_PER_REM : n;
}

export function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

export function readPageHead(source: Source): PageHead {
  const { doc } = source;
  const keep: string[] = [];
  for (const el of doc.head.children) {
    const tag = el.tagName.toLowerCase();
    if (tag === "link" || tag === "style") keep.push(el.outerHTML);
    else if (tag === "script") {
      const src = el.getAttribute("src") ?? "";
      const text = el.textContent ?? "";
      if (/tailwind|iconify|lucide|fontawesome/i.test(src) || /tailwind\.config/.test(text)) {
        keep.push(el.outerHTML);
      }
    }
  }
  return {
    html: keep.join("\n"),
    htmlClass: doc.documentElement.getAttribute("class") ?? "",
    bodyClass: doc.body?.getAttribute("class") ?? "",
    bodyStyle: doc.body?.getAttribute("style") ?? "",
  };
}

/** Parses a declaration value into a hex color when it is a plain color. */
export function colorOfValue(value: string): { hex: string; alpha: number } | null {
  return parseColor(value);
}
