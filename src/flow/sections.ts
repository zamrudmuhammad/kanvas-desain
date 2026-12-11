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
  /** The page a page said everything leads from (`kanvas:role` home), which the layout puts in the middle. */
  hub?: string;
}

const slug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const baseName = (file: string) => file.replace(/#.*$/, "").replace(/\.html?$/i, "");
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
    return { id, name: group.name, kind, implicit: group.implicit, pages: ordered.map((page) => page.key), hub: ordered.find((page) => page.meta.role === "home")?.key };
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
  /** Laid out as a tree or around its home page, where each column is centred on its own line (see `withGap`). */
  centred: boolean;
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

/** Where a page leads, for laying out a flow as a tree: the pages its links open, links of the page itself before its navigation bar's. */
export type Links = Map<string, { to: string; nav: boolean }[]>;

/** Space between the columns of a flow (room for the arrows) and between the pages in a column. */
/** A tree narrower than this many times its height is laid out in rows instead. */
const WIDE_ENOUGH = 1.25;
/** The screen a section is judged against when it is arranged in rows: a wide monitor. */
const SCREEN = { width: 1600, height: 900 };
const GRID_COLUMN_GAP = 170;
export const TREE_COLUMN_GAP = 220;
export const TREE_ROW_GAP = 110;


/**
 * An app or a site as a tree that runs to the right: the page that opens the flow at the left, the pages it opens in the next
 * column, theirs in the next, siblings one under another with their parent in the middle of them. A page reached in several
 * ways sits where it is first reached; a page nothing leads to starts a tree of its own, below. It follows the pages' links, so
 * the arrows between them run forward.
 */
function slotTree(section: Section, boxes: Map<string, LaidOutPage>, origin: { x: number; y: number }, links: Links) {
  const frameH = (key: string) => (boxes.get(key)?.height ?? 0) + FRAME_BAR + FRAME_PAD * 2;
  const frameW = (key: string) => (boxes.get(key)?.width ?? 0) + FRAME_PAD * 2;
  const members = new Set(section.pages.filter((key) => boxes.has(key)));
  const depth = new Map<string, number>();
  const children = new Map<string, string[]>();
  const roots: string[] = [];

  // Breadth first from each page that nothing before it reached, in flow order.
  for (const start of section.pages) {
    if (!members.has(start) || depth.has(start)) continue;
    roots.push(start);
    depth.set(start, 0);
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const key = queue[head];
      const out = links.get(key) ?? [];
      // Its own links first, then its navigation bar's: the buttons say more about the flow than a tab bar every page repeats.
      const ordered = [...out.filter((link) => !link.nav), ...out.filter((link) => link.nav)];
      for (const link of ordered) {
        if (!members.has(link.to) || depth.has(link.to)) continue;
        depth.set(link.to, (depth.get(key) ?? 0) + 1);
        children.set(key, [...(children.get(key) ?? []), link.to]);
        queue.push(link.to);
      }
    }
  }

  // Four or more pages that only this page opens (the tabs of an app) wrap into a grid, so the flow does not become a tower.
  const grid = new Map<string, number>();
  for (const [key, kids] of children) {
    if (kids.length >= 4 && kids.every((kid) => !(children.get(kid)?.length))) grid.set(key, Math.ceil(kids.length / 3));
  }

  // The column of each page: one past its parent's (a grid spreads its pages over several).
  const column = new Map<string, number>();
  for (const root of roots) column.set(root, 0);
  const walk = (key: string) => {
    const kids = children.get(key) ?? [];
    const wrap = grid.get(key);
    kids.forEach((kid, i) => {
      column.set(kid, (column.get(key) ?? 0) + 1 + (wrap ? i % wrap : 0));
      walk(kid);
    });
  };
  for (const root of roots) walk(root);

  // Each column is as wide as its widest page.
  const columnWidth: number[] = [];
  for (const [key, d] of column) columnWidth[d] = Math.max(columnWidth[d] ?? 0, frameW(key));
  const columnX: number[] = [];
  let x = origin.x;
  for (let d = 0; d < columnWidth.length; d++) {
    columnX[d] = x;
    x += (columnWidth[d] ?? 0) + TREE_COLUMN_GAP;
  }

  /** The rows of a grid, each as tall as its tallest page. */
  const gridRows = (key: string): string[][] => {
    const kids = children.get(key) ?? [];
    const wrap = grid.get(key) ?? 1;
    const rows: string[][] = [];
    kids.forEach((kid, i) => {
      if (i % wrap === 0) rows.push([]);
      rows[rows.length - 1].push(kid);
    });
    return rows;
  };
  const rowHeight = (row: string[]) => Math.max(...row.map(frameH));

  // A subtree is as tall as its children stacked, or as its own page if that is taller.
  const span = new Map<string, number>();
  const measure = (key: string): number => {
    const kids = children.get(key) ?? [];
    let stacked: number;
    if (grid.has(key)) stacked = gridRows(key).reduce((sum, row, i) => sum + rowHeight(row) + (i ? TREE_ROW_GAP : 0), 0);
    else stacked = kids.reduce((sum, kid, i) => sum + measure(kid) + (i ? TREE_ROW_GAP : 0), 0);
    const height = Math.max(frameH(key), stacked);
    span.set(key, height);
    return height;
  };

  const positions: Record<string, { x: number; y: number }> = {};
  const frames: Rect[] = [];
  const put = (key: string, frameTop: number) => {
    const box = boxes.get(key) as LaidOutPage;
    const slotted = { x: columnX[column.get(key) ?? 0] + FRAME_PAD, y: frameTop + FRAME_BAR + FRAME_PAD };
    const at = box.pinned ?? slotted;
    positions[key] = at;
    frames.push(frameRect(at.x, at.y, box.width, box.height));
  };
  const place = (key: string, top: number) => {
    const own = frameH(key);
    const height = span.get(key) ?? own;
    put(key, top + (height - own) / 2);
    const kids = children.get(key) ?? [];
    if (grid.has(key)) {
      const rows = gridRows(key);
      const stacked = rows.reduce((sum, row, i) => sum + rowHeight(row) + (i ? TREE_ROW_GAP : 0), 0);
      let rowTop = top + (height - stacked) / 2;
      for (const row of rows) {
        const h = rowHeight(row);
        for (const kid of row) put(kid, rowTop + (h - frameH(kid)) / 2);
        rowTop += h + TREE_ROW_GAP;
      }
      return;
    }
    const stacked = kids.reduce((sum, kid, i) => sum + (span.get(kid) ?? 0) + (i ? TREE_ROW_GAP : 0), 0);
    let childTop = top + (height - stacked) / 2;
    for (const kid of kids) {
      place(kid, childTop);
      childTop += (span.get(kid) ?? 0) + TREE_ROW_GAP;
    }
  };

  let top = origin.y;
  for (const root of roots) {
    measure(root);
    place(root, top);
    top += (span.get(root) ?? 0) + ROW_GAP;
  }

  // A flow with a home page: that page in the middle, the rest spread to its left and right.
  const hub = hubOf(section, members, roots, links);
  if (hub && members.size >= 4) return slotHub(hub, [...depth.keys()], boxes, origin, links, members);

  // A tree that came out as a tower (a screen reaching the next, which reaches the next) is no use on a wide monitor: lay the same
  // pages, in the order the flow reaches them, in rows instead.
  const box = frames.length > 0 ? union(frames) : undefined;
  if (box && members.size >= 4 && box.width < box.height * WIDE_ENOUGH) {
    return slotGridOrdered([...depth.keys()], boxes, origin);
  }
  return { positions, frames, centred: true as boolean };
}

/** The page a flow leads from: the one that said so, else the first page when it opens a few pages of its own or is named like a home. */
function hubOf(section: Section, members: Set<string>, roots: string[], links: Links): string | undefined {
  if (section.hub && members.has(section.hub)) return section.hub;
  const first = roots[0];
  if (!first) return undefined;
  const own = new Set((links.get(first) ?? []).filter((link) => !link.nav && members.has(link.to) && link.to !== first).map((link) => link.to));
  const named = /(^|[/:\-_])(index|home|beranda|dashboard|landing|main)(\b|[-_.])/i.test(first);
  return own.size >= 2 || named ? first : undefined;
}

/** Most pages stacked in one column beside the home page. */
const HUB_STACK = 2;
const HUB_COLUMN_GAP = 200;

/**
 * The home page in the middle, every other page in the order the flow reaches it, handed alternately to the right and to the left
 * of it; each side fills outwards in columns of two, every column centred on the home page's line. So the first things the home
 * page opens sit right next to it, and the flow reads outwards both ways, like a map instead of a line.
 */
function slotHub(hub: string, order: string[], boxes: Map<string, LaidOutPage>, origin: { x: number; y: number }, links: Links, members: Set<string>) {
  const frameH = (key: string) => (boxes.get(key)?.height ?? 0) + FRAME_BAR + FRAME_PAD * 2;
  const frameW = (key: string) => (boxes.get(key)?.width ?? 0) + FRAME_PAD * 2;

  // Reached from the home page first, so what it opens is nearest to it; whatever it cannot reach follows in flow order.
  const reached: string[] = [];
  const seen = new Set([hub]);
  const queue = [hub];
  for (let head = 0; head < queue.length; head++) {
    const out = links.get(queue[head]) ?? [];
    for (const link of [...out.filter((entry) => !entry.nav), ...out.filter((entry) => entry.nav)]) {
      if (!members.has(link.to) || seen.has(link.to)) continue;
      seen.add(link.to);
      reached.push(link.to);
      queue.push(link.to);
    }
  }
  for (const key of order) if (!seen.has(key) && members.has(key)) reached.push(key);

  const right: string[] = [];
  const left: string[] = [];
  reached.forEach((key, i) => (i % 2 === 0 ? right : left).push(key));
  const columnsOf = (side: string[]) => {
    const columns: string[][] = [];
    side.forEach((key, i) => {
      if (i % HUB_STACK === 0) columns.push([]);
      columns[columns.length - 1].push(key);
    });
    return columns;
  };
  const rightColumns = columnsOf(right);
  const leftColumns = columnsOf(left);
  const columnWidth = (column: string[]) => Math.max(...column.map(frameW));
  const stackHeight = (column: string[]) => column.reduce((sum, key, i) => sum + frameH(key) + (i ? ROW_GAP : 0), 0);

  const height = Math.max(frameH(hub), ...[...rightColumns, ...leftColumns].map(stackHeight));
  const middle = origin.y + height / 2;
  const leftSpan = leftColumns.reduce((sum, column) => sum + columnWidth(column) + HUB_COLUMN_GAP, 0);
  const hubX = origin.x + leftSpan;

  const positions: Record<string, { x: number; y: number }> = {};
  const frames: Rect[] = [];
  const put = (key: string, frameLeft: number, frameTop: number) => {
    const box = boxes.get(key) as LaidOutPage;
    const at = box.pinned ?? { x: frameLeft + FRAME_PAD, y: frameTop + FRAME_BAR + FRAME_PAD };
    positions[key] = at;
    frames.push(frameRect(at.x, at.y, box.width, box.height));
  };
  put(hub, hubX, middle - frameH(hub) / 2);

  const spread = (columns: string[][], direction: 1 | -1) => {
    let edge = direction === 1 ? hubX + frameW(hub) + HUB_COLUMN_GAP : hubX - HUB_COLUMN_GAP;
    for (const column of columns) {
      const width = columnWidth(column);
      const left = direction === 1 ? edge : edge - width;
      let top = middle - stackHeight(column) / 2;
      for (const key of column) {
        // Pages narrower than their column sit in its middle.
        put(key, left + (width - frameW(key)) / 2, top);
        top += frameH(key) + ROW_GAP;
      }
      edge = direction === 1 ? edge + width + HUB_COLUMN_GAP : edge - width - HUB_COLUMN_GAP;
    }
  };
  spread(rightColumns, 1);
  spread(leftColumns, -1);
  return { positions, frames, centred: true as boolean };
}

/** Pages in `order`, in rows that make the whole fit a wide monitor biggest, each row as tall as its tallest page. */
function slotGridOrdered(order: string[], boxes: Map<string, LaidOutPage>, origin: { x: number; y: number }) {
  const keys = order.filter((key) => boxes.has(key));
  const frameH = (key: string) => (boxes.get(key)?.height ?? 0) + FRAME_BAR + FRAME_PAD * 2;
  const frameW = (key: string) => (boxes.get(key)?.width ?? 0) + FRAME_PAD * 2;
  const measure = (perRow: number) => {
    const columns: number[] = [];
    const rows: number[] = [];
    keys.forEach((key, i) => {
      columns[i % perRow] = Math.max(columns[i % perRow] ?? 0, frameW(key));
      rows[Math.floor(i / perRow)] = Math.max(rows[Math.floor(i / perRow)] ?? 0, frameH(key));
    });
    const width = columns.reduce((sum, value) => sum + value, 0) + GRID_COLUMN_GAP * (columns.length - 1);
    const height = rows.reduce((sum, value) => sum + value, 0) + ROW_GAP * (rows.length - 1);
    return { columns, rows, width, height };
  };
  // Rows of nearly equal length (never one page left alone on the last row), as many as make the whole fit a monitor biggest.
  let best = keys.length;
  let bestScore = Infinity;
  for (let rowCount = 1; rowCount <= keys.length; rowCount++) {
    const perRow = Math.ceil(keys.length / rowCount);
    const { width, height } = measure(perRow);
    // How large the whole shows when it is fitted to a screen: the arrangement that shows biggest is the one that suits the monitor.
    const score = -Math.min(SCREEN.width / width, SCREEN.height / height);
    if (score < bestScore - 1e-9) {
      best = perRow;
      bestScore = score;
    }
  }
  const { columns, rows } = measure(best);
  const columnX: number[] = [];
  let x = origin.x;
  for (const width of columns) {
    columnX.push(x);
    x += width + GRID_COLUMN_GAP;
  }
  const rowY: number[] = [];
  let y = origin.y;
  for (const height of rows) {
    rowY.push(y);
    y += height + ROW_GAP;
  }
  const positions: Record<string, { x: number; y: number }> = {};
  const frames: Rect[] = [];
  keys.forEach((key, i) => {
    const page = boxes.get(key) as LaidOutPage;
    const slotted = { x: columnX[i % best] + FRAME_PAD, y: rowY[Math.floor(i / best)] + FRAME_BAR + FRAME_PAD };
    const at = page.pinned ?? slotted;
    positions[key] = at;
    frames.push(frameRect(at.x, at.y, page.width, page.height));
  });
  return { positions, frames };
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
 * A way to change the empty space along one axis: `intervals` are the stretches the pages cover; the space between them (what is
 * covered by no page) is made `factor` times as long, from `anchor` on. Covered stretches keep their length, so no two pages ever
 * come closer than the new space, and none ends up on another.
 */
export function remapAxis(intervals: [number, number][], factor: number, anchor: number): (value: number) => number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return (value) => {
    let covered = 0;
    for (const [start, end] of merged) covered += Math.max(0, Math.min(end, value) - Math.max(start, anchor));
    return anchor + covered + factor * (value - anchor - covered);
  };
}

/**
 * An arrangement with the space between its pages made `share.x` times as long across and `share.y` down, from its top left corner.
 * Across, it is the empty space of the whole arrangement that is stretched, so columns stay lined up. Down, a design laid out as a tree
 * or around its home page (`centred`: each column centred on its own line, so a page in the next column can sit beside the gap) is
 * stretched column by column, each around its own middle; any other arrangement (rows) is stretched as a whole.
 */
function withGap(
  arranged: { positions: Record<string, { x: number; y: number }>; frames: Rect[] },
  boxes: Map<string, LaidOutPage>,
  share: { x: number; y: number },
  centred: boolean,
): { positions: Record<string, { x: number; y: number }>; frames: Rect[] } {
  const rects = Object.entries(arranged.positions).flatMap(([key, at]) => {
    const box = boxes.get(key);
    return box ? [{ key, ...frameRect(at.x, at.y, box.width, box.height) }] : [];
  });
  if (rects.length === 0) return arranged;
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const x = remapAxis(rects.map((rect) => [rect.x, rect.x + rect.width]), share.x, left);
  const moved = rects.map((rect) => ({ ...rect, x: x(rect.x) }));

  if (!centred) {
    const y = remapAxis(moved.map((rect) => [rect.y, rect.y + rect.height]), share.y, top);
    for (const rect of moved) rect.y = y(rect.y);
  } else {
    // The columns: pages whose stretches across overlap.
    const order = [...moved].sort((a, b) => a.x - b.x);
    const columns: (typeof moved)[] = [];
    let reach = -Infinity;
    for (const rect of order) {
      if (columns.length === 0 || rect.x >= reach) columns.push([rect]);
      else columns[columns.length - 1].push(rect);
      reach = Math.max(reach, rect.x + rect.width);
    }
    for (const column of columns) {
      const first = Math.min(...column.map((rect) => rect.y));
      const last = Math.max(...column.map((rect) => rect.y + rect.height));
      const y = remapAxis(column.map((rect) => [rect.y, rect.y + rect.height]), share.y, first);
      const next = column.map((rect) => y(rect.y));
      const nextLast = Math.max(...column.map((rect, i) => next[i] + rect.height));
      // Around the middle it had.
      const shift = (first + last) / 2 - (first + nextLast) / 2;
      column.forEach((rect, i) => {
        rect.y = next[i] + shift;
      });
    }
  }

  const positions: Record<string, { x: number; y: number }> = {};
  const frames: Rect[] = [];
  for (const rect of moved) {
    positions[rect.key] = { x: rect.x + FRAME_PAD, y: rect.y + FRAME_BAR + FRAME_PAD };
    frames.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
  }
  return { positions, frames };
}

/**
 * Where a page dropped at `dropped` (its top left, as drawn) belongs in the arrangement before the gap adjuster: the drawn
 * arrangement is given the inverse of the gap, so a page put by hand stays where it was put when the gap changes afterwards.
 */
export function pointBeforeGap(
  drawn: { key: string; x: number; y: number; width: number; height: number }[],
  dropped: { key: string; x: number; y: number },
  share: { x: number; y: number },
  centred: boolean,
): { x: number; y: number } {
  if (share.x === 1 && share.y === 1) return { x: dropped.x, y: dropped.y };
  const boxes = new Map<string, LaidOutPage>();
  const positions: Record<string, { x: number; y: number }> = {};
  for (const page of drawn) {
    boxes.set(page.key, { key: page.key, width: page.width, height: page.height });
    positions[page.key] = page.key === dropped.key ? { x: dropped.x, y: dropped.y } : { x: page.x, y: page.y };
  }
  if (!boxes.has(dropped.key)) return { x: dropped.x, y: dropped.y };
  const back = withGap({ positions, frames: [] }, boxes, { x: 1 / share.x, y: 1 / share.y }, centred);
  return back.positions[dropped.key] ?? { x: dropped.x, y: dropped.y };
}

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
  /** Where each page leads: apps and sites are laid out as a tree along these, once any are known. */
  links?: Links,
  /** The user's gap adjuster, per section: how far apart its pages are across and down, as shares of the usual gap (1 = as laid out). */
  gaps?: Record<string, { x: number; y: number }>,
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
    // An app or a site is a tree along its links, once its pages have any; everything else is a row that wraps.
    const treed = (section.kind === "app" || section.kind === "web") && !!links && members.some((key) => (links.get(key) ?? []).length > 0);
    // How far apart the pages are (the user's gap adjuster) is applied to the finished arrangement, whatever it is: the empty space between
    // the pages shrinks or grows, the pages themselves and the order they are in stay as they are.
    const share = gaps?.[section.id] ?? { x: 1, y: 1 };
    let centredLayout = false;
    const arrange = (at: { x: number; y: number }) => {
      const laidOut = treed ? slotTree({ ...section, pages: members }, byKey, at, links as Links) : slot({ ...section, pages: members }, byKey, at);
      centredLayout = "centred" in laidOut && laidOut.centred === true;
      return share.x === 1 && share.y === 1 ? laidOut : withGap(laidOut, byKey, share, centredLayout);
    };
    let result = arrange(origin);
    let area = areaOf(result.frames);
    // On top of another section: down past it (a section that was never moved by the user only).
    for (let guard = 0; guard < 40; guard++) {
      const hit = placed.find((rect) => overlaps(area, rect));
      if (!hit || pinnedFrames.length === members.length) break;
      origin = { x: origin.x, y: origin.y + (hit.y + hit.height - area.y) + SECTION_GAP / 2 };
      result = arrange(origin);
      area = areaOf(result.frames);
    }
    placed.push(area);
    origins[section.id] = origin;
    laid.push({ section, origin, positions: result.positions, rect: area, centred: centredLayout });
  }
  // Back in the order the sections came in.
  const index = new Map(sections.map((section, i) => [section.id, i]));
  laid.sort((a, b) => (index.get(a.section.id) ?? 0) - (index.get(b.section.id) ?? 0));
  return { laid, origins };
}
