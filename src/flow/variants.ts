/**
 * States on the Design canvas. A page that lists states in `<meta name="kanvas:states">` (see states.ts) also appears once per state,
 * as a picture of the page with `data-state="<state>"` on its <body>, next to the page: they are virtual pages named
 * `orders.html#empty`. Nothing is written to disk for them: their html is the page's own with the attribute set, so a state is
 * photographed, measured, cached and laid out like any page, and the prototype arrows that open it (a button with
 * data-set-state, a link to `orders.html#empty`) end at its picture.
 */

import type { PlacedFrame } from "../preview/frames";
import { FIXED_KINDS, parsePageMeta } from "./meta";

/** The most states drawn for one page (the rest stay in the page, just not as pictures). */
export const MAX_STATES = 8;

export const isVariant = (file: string | undefined) => !!file && file.includes("#");
export const parentFile = (file: string) => file.split("#")[0];
export const stateOfFile = (file: string) => (file.includes("#") ? file.slice(file.indexOf("#") + 1) : undefined);

/** The states of a page other than its default one, as it lists them; none for a slide, a document, a post or a banner. */
export function declaredStates(html: string | undefined): string[] {
  if (!html) return [];
  const meta = parsePageMeta(html);
  if (meta.size || (meta.kind && FIXED_KINDS.includes(meta.kind))) return [];
  const seen = new Set<string>();
  for (const state of meta.states ?? []) {
    const name = state.trim();
    if (name && name.toLowerCase() !== "default" && /^[\w-]+$/.test(name)) seen.add(name);
  }
  return [...seen].slice(0, MAX_STATES);
}

/** The page's html with `data-state` set on its <body>. */
export function withStateAttribute(html: string, state: string): string {
  const body = /<body\b([^>]*)>/i.exec(html);
  if (!body) return html;
  const attributes = body[1];
  const next = /\sdata-state\s*=\s*(["'])[^"']*\1/i.test(attributes)
    ? attributes.replace(/\sdata-state\s*=\s*(["'])[^"']*\1/i, ` data-state="${state}"`)
    : `${attributes} data-state="${state}"`;
  return html.replace(body[0], `<body${next}>`);
}

/** One frame per state of each page, straight after its page (their places are decided by the section layout). */
export function variantFrames(frames: PlacedFrame[], htmls: Record<string, string>): PlacedFrame[] {
  const out: PlacedFrame[] = [];
  for (const frame of frames) {
    if (frame.kind !== "design" || frame.page === undefined) continue;
    for (const state of declaredStates(htmls[frame.page])) {
      const file = `${frame.page}#${state}`;
      out.push({ ...frame, key: `page:${file}`, page: file });
    }
  }
  return out;
}

/** The html of every page, plus the html of every state of a page under its virtual name. */
export function withVariantHtml(htmls: Record<string, string>, variants: PlacedFrame[]): Record<string, string> {
  if (variants.length === 0) return htmls;
  const out = { ...htmls };
  for (const frame of variants) {
    const file = frame.page as string;
    const html = htmls[parentFile(file)];
    if (html !== undefined) out[file] = withStateAttribute(html, stateOfFile(file) as string);
  }
  return out;
}
