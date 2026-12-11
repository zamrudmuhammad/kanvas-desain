/**
 * Sections: the pages that belong to one design (a mobile app, a site, a deck, a set of banners), in the order of its flow,
 * and where each section sits on the canvas. The agent never picks coordinates: a section starts at a place of its own, below
 * what is already there, and its pages are slotted in order along rows that wrap. A page the user moved keeps the place they
 * gave it.
 */

import { FRAME_BAR, FRAME_PAD, GAP } from "../preview/frames";
import { FIXED_KINDS, fixedSizeOf, inferKind, parsePageMeta, type PageMeta, type SectionKind } from "./meta";

export interface SectionPage {
  key: string;
  file: string;
  meta: PageMeta;
  /** The width the user gave the page, if they did. */
  width?: number;
}

export interface Section {
  /** Stable while the name stays: `s:<slug>` for a named one, `f:<prefix>` for one grouped by file name. */
  id: string;
  name: string;
  kind: SectionKind;
  /** True when no page named it and it was guessed from the file names. */
  implicit: boolean;
  /** Page keys in flow order. */
  pages: string[];
}

const slug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const baseName = (file: string) => file.replace(/\.html?$/i, "");
const tokens = (file: string) => baseName(file).split(/[-_ ]+/).filter(Boolean);
const titleCase = (text: string) => text.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Pages that open a flow come first when nothing says otherwise. */
const OPENERS = /^(index|home|beranda|splash|welcome|landing|cover|intro|title)/i;

export function buildSections(pages: { key: string; file: string; html: string | undefined; width?: number }[]): Section[] {
  const infos: SectionPage[] = pages.map((page) => ({ key: page.key, file: page.file, meta: parsePageMeta(page.html), width: page.width }));
  const groups = new Map<string, { name: string; implicit: boolean; pages: SectionPage[] }>();
  const add = (id: string, name: string, implicit: boolean, page: SectionPage) => {
    const group = groups.get(id) ?? { name, implicit, pages: [] };
    group.pages.push(page);
    groups.set(id, group);
  };

  // Named by the page itself.
  const loose: SectionPage[] = [];
  for (const page of infos) {
    const name = page.meta.section?.trim();
    if (name && slug(name)) add(`s:${slug(name)}`, name, false, page);
    else loose.push(page);
  }

  // The rest, by the start of the file name: two words shared by at least two pages, else one word shared by at least two.
  const claim = (depth: number, rest: SectionPage[]) => {
    const byPrefix = new Map<string, SectionPage[]>();
    for (const page of rest) {
      const words = tokens(page.file);
      if (words.length <= depth) continue;
      const prefix = words.slice(0, depth).join("-").toLowerCase();
      byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), page]);
    }
    const taken = new Set<SectionPage>();
    for (const [prefix, members] of byPrefix) {
      if (members.length < 2) continue;
      for (const page of members) {
        add(`f:${prefix}`, titleCase(prefix.replace(/-/g, " ")), true, page);
        taken.add(page);
      }
    }
    return rest.filter((page) => !taken.has(page));
  };
  let rest = claim(2, loose);
  rest = claim(1, rest);
  for (const page of rest) add(`f:${slug(baseName(page.file))}`, titleCase(baseName(page.file).replace(/[-_]+/g, " ")), true, page);

  return [...groups.entries()].map(([id, group]) => {
    const ordered = [...group.pages].sort((a, b) => {
      const ao = a.meta.order ?? (OPENERS.test(a.file) ? -1 : Number.POSITIVE_INFINITY);
      const bo = b.meta.order ?? (OPENERS.test(b.file) ? -1 : Number.POSITIVE_INFINITY);
      return ao === bo ? natural(a.file, b.file) : ao - bo;
    });
    const kinds = ordered.map((page) => page.meta.kind ?? inferKind(page.meta, page.file, page.width));
    // A section is one kind: what its pages say most often.
    const counts = new Map<SectionKind, number>();
    for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
    const kind = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return { id, name: group.name, kind, implicit: group.implicit, pages: ordered.map((page) => page.key) };
  });
}

/**
 * The exact size a page has (a slide or an ad). Only a page that says so gets one: a page that merely looks like a deck from its
 * file name keeps the width of its device and the height of its content, so nothing is cut off.
 */
export function exactSizes(pages: { key: string; file: string; html: string | undefined }[]): Record<string, { width: number; height: number }> {
  const sizes: Record<string, { width: number; height: number }> = {};
  for (const page of pages) {
    const meta = parsePageMeta(page.html);
    const kind = meta.kind;
    const size = meta.size ?? (kind && FIXED_KINDS.includes(kind) ? fixedSizeOf(meta, kind) : undefined);
    if (size) sizes[page.key] = size;
  }
  return sizes;
}

/** How many pages a row holds before it wraps. */
export const ROW_LENGTH: Record<SectionKind, number> = { app: 6, web: 3, slides: 4, document: 4, social: 5, banner: 4 };

/** Space around a section's pages, with room above for its label, and the space between sections and between its rows. */
export const SECTION_PAD = 56;
export const SECTION_HEAD = 140;
export const SECTION_GAP = 220;
export const ROW_GAP = 150;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LaidOutPage {
  key: string;
  width: number;
  height: number;
  /** Where the user put it, if they did. */
  pinned?: { x: number; y: number };
}

export interface LaidSection {
  section: Section;
  /** The section's start (the top left of its first frame), as used. */
  origin: { x: number; y: number };
  /** Page top-left positions. */
  positions: Record<string, { x: number; y: number }>;
  /** The area drawn around the section: its pages' frames with padding, and room above for the label. */
  rect: Rect;
}

const frameRect = (x: number, y: number, width: number, height: number): Rect => ({
  x: x - FRAME_PAD,
  y: y - FRAME_BAR - FRAME_PAD,
  width: width + FRAME_PAD * 2,
  height: height + FRAME_BAR + FRAME_PAD * 2,
});

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function union(rects: Rect[]): Rect {
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The section's pages laid out along wrapping rows from `origin`; a pinned page keeps its own place. */
function slot(section: Section, boxes: Map<string, LaidOutPage>, origin: { x: number; y: number }) {
  const positions: Record<string, { x: number; y: number }> = {};
  const frames: Rect[] = [];
  const perRow = ROW_LENGTH[section.kind];
  let rowTop = origin.y;
  let cursor = origin.x;
  let rowHeight = 0;
  let inRow = 0;
  for (const key of section.pages) {
    const box = boxes.get(key);
    if (!box) continue;
    if (inRow === perRow) {
      rowTop += rowHeight + ROW_GAP;
      cursor = origin.x;
      rowHeight = 0;
      inRow = 0;
    }
    const slotted = { x: cursor + FRAME_PAD, y: rowTop + FRAME_BAR + FRAME_PAD };
    const at = box.pinned ?? slotted;
    positions[key] = at;
    frames.push(frameRect(at.x, at.y, box.width, box.height));
    cursor += box.width + FRAME_PAD * 2 + GAP;
    rowHeight = Math.max(rowHeight, box.height + FRAME_BAR + FRAME_PAD * 2);
    inRow += 1;
  }
  return { positions, frames };
}

const areaOf = (frames: Rect[]): Rect => {
  const box = union(frames);
  return { x: box.x - SECTION_PAD, y: box.y - SECTION_HEAD, width: box.width + SECTION_PAD * 2, height: box.height + SECTION_HEAD + SECTION_PAD };
};

/**
 * Lays every section out. A section with no saved start goes below everything already on the canvas (the other sections and
 * `others`, such as drawn frames); one that would land on another is moved down past it. `origins` says which starts were
 * decided, so the caller can keep them and the section does not move when others are added.
 */
export function layoutSections(
  sections: Section[],
  boxes: LaidOutPage[],
  saved: Record<string, { x: number; y: number }> | undefined,
  others: Rect[],
): { laid: LaidSection[]; origins: Record<string, { x: number; y: number }> } {
  const byKey = new Map(boxes.map((box) => [box.key, box]));
  const placed: Rect[] = [...others];
  const laid: LaidSection[] = [];
  const origins: Record<string, { x: number; y: number }> = {};

  // Sections that already have a start are laid first, so a new one finds them in its way and goes below.
  const ordered = [...sections].sort((a, b) => Number(!!saved?.[b.id]) - Number(!!saved?.[a.id]));
  for (const section of ordered) {
    const members = section.pages.filter((key) => byKey.has(key));
    if (members.length === 0) continue;
    const pinnedFrames = members.flatMap((key) => {
      const box = byKey.get(key) as LaidOutPage;
      return box.pinned ? [frameRect(box.pinned.x, box.pinned.y, box.width, box.height)] : [];
    });
    let origin = saved?.[section.id];
    if (!origin) {
      const all = [...placed, ...pinnedFrames];
      origin = all.length
        ? { x: Math.min(...all.map((r) => r.x)) + SECTION_PAD, y: Math.max(...all.map((r) => r.y + r.height)) + SECTION_GAP + SECTION_HEAD }
        : { x: FRAME_PAD, y: FRAME_BAR + FRAME_PAD };
    }
    let result = slot({ ...section, pages: members }, byKey, origin);
    let area = areaOf(result.frames);
    // On top of another section: down past it (a section that was never moved by the user only).
    for (let guard = 0; guard < 40; guard++) {
      const hit = placed.find((rect) => overlaps(area, rect));
      if (!hit || pinnedFrames.length === members.length) break;
      origin = { x: origin.x, y: origin.y + (hit.y + hit.height - area.y) + SECTION_GAP / 2 };
      result = slot({ ...section, pages: members }, byKey, origin);
      area = areaOf(result.frames);
    }
    placed.push(area);
    origins[section.id] = origin;
    laid.push({ section, origin, positions: result.positions, rect: area });
  }
  // Back in the order the sections came in.
  const index = new Map(sections.map((section, i) => [section.id, i]));
  laid.sort((a, b) => (index.get(a.section.id) ?? 0) - (index.get(b.section.id) ?? 0));
  return { laid, origins };
}
