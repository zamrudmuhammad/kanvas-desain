/**
 * A new blank page made from a size in the "+" menus: it already carries the tags that put it in the right section, in the right
 * place of the flow and at the right size, so the agent only has to design it.
 */

import { DESIGN_DEVICES } from "../preview/frames";
import { parsePageMeta, type SectionKind } from "./meta";
import { kindOfSize, presetById, presetOfSize } from "./presets";
import type { Section } from "./sections";

export interface SizeChoice {
  /** The preset it came from, if it is one. */
  id?: string;
  name: string;
  width: number;
  height: number;
}

export interface NewPage {
  /** The file to write, and its html. */
  file: string;
  html: string;
  section: string;
  kind: SectionKind;
}

/** True for a page still holding the placeholder from `buildNewPage` (nothing designed in it yet). */
export function isBlankPage(html: string | undefined): boolean {
  if (!html) return false;
  const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1]?.trim() ?? "";
  return /^<p>[^<]*— ask the agent to design this page\.<\/p>$/.test(body);
}

/** What kind of design a size starts: a phone or a tablet is an app, a desktop is a site, the rest by its group. */
export function kindOfChoice(choice: SizeChoice): SectionKind {
  if (
    choice.name === "Mobile" ||
    choice.name === "Tablet" ||
    /^(iphone|ipad|android)-/.test(choice.id ?? "")
  ) {
    return "app";
  }
  if (choice.name === "Desktop" || /^(web|desktop|macbook)-/.test(choice.id ?? "")) {
    return "web";
  }
  return presetById(choice.id)?.kind ?? kindOfSize(choice.width, choice.height);
}

const KIND_NOUN: Record<SectionKind, string> = { app: "app", web: "site", slides: "deck", document: "document", social: "posts", banner: "banners" };

const slug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "page";

const escapeAttr = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * The page to make for `choice`. It joins `target` (the design the user has selected) when that is the same kind of design and
 * its pages are the same kind of size, with the next order number; otherwise it starts a new section of its own.
 */
export function buildNewPage(
  choice: SizeChoice,
  target: { section: Section; files: { file: string; html: string | undefined }[] } | undefined,
  sections: Section[],
  taken: string[],
  forceJoin = false,
): NewPage {
  const guessedKind = kindOfChoice(choice);
  const joins = Boolean(target && (forceJoin || target.section.kind === guessedKind));
  const kind = joins && target ? target.section.kind : guessedKind;
  const name = joins && target
    ? target.section.name
    : (() => {
        const base = `Untitled ${KIND_NOUN[kind]}`;
        const used = new Set(sections.map((section) => section.name.toLowerCase()));
        let candidate = base;
        for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} ${n}`;
        return candidate;
      })();

  // The file name starts with what the design's other pages start with.
  const prefix = joins && target
    ? (target.files[0]?.file.replace(/\.html?$/i, "").replace(/-\d+$/, "").split(/[-_ ]+/).slice(0, 2).join("-") || slug(name))
    : slug(name);
  const orders = joins && target ? target.files.map((entry) => parsePageMeta(entry.html).order ?? 0) : [];
  const order = joins && target ? Math.max(target.files.length, ...orders) + 1 : 1;
  let file = `${prefix}-${order}.html`;
  for (let n = order + 1; taken.includes(file); n++) file = `${prefix}-${n}.html`;

  const fixed = kind !== "app" && kind !== "web";
  const device = choice.name === "Mobile" ? "mobile" : choice.name === "Tablet" ? "tablet" : DESIGN_DEVICES.find((item) => item.width === choice.width)?.id ?? "desktop";
  const size = (presetById(choice.id) ?? presetOfSize(choice.width, choice.height))?.id ?? `${choice.width}x${choice.height}`;
  const label = `${choice.name} · ${choice.width}×${choice.height}`;
  const sizing = fixed
    ? `html, body { width: ${choice.width}px; height: ${choice.height}px; overflow: hidden; }`
    : "html, body { min-height: 100%; }";
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeAttr(name)} ${order}</title>
  <meta name="kanvas:section" content="${escapeAttr(name)}">
  <meta name="kanvas:kind" content="${kind}">
  <meta name="kanvas:order" content="${order}">
  ${fixed ? `<meta name="kanvas:size" content="${size}">` : `<meta name="kanvas:device" content="${device}">`}
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; display: grid; place-items: center; font-family: system-ui, sans-serif; color: #9a9aa3; background: #ffffff; }
    ${sizing}
  </style>
</head>
<body>
  <p>${escapeAttr(label)} — ask the agent to design this page.</p>
</body>
</html>
`;
  return { file, html, section: name, kind };
}
