/**
 * Does the page fit its frame? An agent writes a slide, a post or an A4 page without ever seeing it, so it misjudges how tall its
 * text runs, and `overflow: hidden` on a fixed frame cuts the rest off without a word. This reads the laid-out page (in the same
 * hidden frame that measures it) and says exactly what does not fit:
 * - fixed frames (slides, documents, social, banners): text or pictures that run past an edge, and the amount; and text pressed
 *   against an edge (it fits, but has eaten the frame's margin, which reads as content falling off);
 * - every page: text cut off by its own box (a card with overflow hidden that is too small for what it holds);
 * - screens (app, web): anything wider than the device, which would scroll sideways (the height of a screen may grow);
 * - fixed frames: text too small to read at that size, so "make it fit" is never done by shrinking type past legibility.
 * Text clipped on purpose (an ellipsis, a line clamp) and content in a box that scrolls are left alone, and so is decoration
 * that bleeds off the edge on purpose (a shape or picture placed with position absolute or fixed).
 */

import type { SectionKind } from "./meta";

export type LayoutIssueKind = "overflow" | "edge" | "clipped" | "wide" | "small";

export interface LayoutIssue {
  kind: LayoutIssueKind;
  /** What it is, in words an agent can act on: which element, which edge, how many pixels. */
  detail: string;
}

/** A little past the edge is rounding, a shadow or an italic overhang, not a cut. */
const SLACK = 4;

/** The clear margin text keeps from a fixed frame's edges: 3% of its short side (32px on a 1920×1080 slide, 3px on a 728×90 banner). */
export const edgeMarginPx = (width: number, height: number) => Math.max(3, Math.round(Math.min(width, height) * 0.03));

/** What a story (1080×1920) keeps clear for the platform's own bars: about 250px at the top and 340px at the bottom. */
const STORY_SAFE = { top: 0.13, bottom: 0.177 };

/** The smallest text that still reads in a frame of this kind and width (about a caption: a slide's 10 pt, a document's 7.5 pt). */
export function minReadablePx(kind: SectionKind, width: number): number {
  switch (kind) {
    case "slides":
      return Math.round(width / 96);
    case "document":
      return 10;
    case "social":
      return Math.round(width / 54);
    case "banner":
      return 10;
    default:
      return 0;
  }
}

/** A short, recognisable name for an element: its tag, id or first classes. */
function nameOf(element: Element): string {
  const tag = element.tagName.toLowerCase();
  if (element.id) return `${tag}#${element.id}`;
  const classes = Array.from(element.classList)
    .filter((name) => !/[:[\]/]/.test(name))
    .slice(0, 2);
  return classes.length ? `${tag}.${classes.join(".")}` : tag;
}

const snippet = (text: string) => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > 40 ? `${clean.slice(0, 38)}…` : clean;
};

/** Placed out of the flow (absolute or fixed), by itself or by an ancestor: decoration that may bleed off the edge on purpose. */
function outOfFlow(element: Element, view: Window): boolean {
  for (let node: Element | null = element; node && node !== element.ownerDocument.body; node = node.parentElement) {
    const position = view.getComputedStyle(node).position;
    if (position === "absolute" || position === "fixed") return true;
  }
  return false;
}

/** The nearest ancestor that cuts what is outside it (overflow hidden or clip, not html or body), unless it does so on purpose. */
function clippingBox(element: Element, view: Window): { box: DOMRect; owner: Element } | "scrolls" | "intended" | null {
  const doc = element.ownerDocument;
  for (let node = element.parentElement; node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
    const style = view.getComputedStyle(node);
    if (style.textOverflow === "ellipsis" || (style.webkitLineClamp && style.webkitLineClamp !== "none")) return "intended";
    const x = style.overflowX;
    const y = style.overflowY;
    if (x === "auto" || x === "scroll" || y === "auto" || y === "scroll") return "scrolls";
    if (x === "hidden" || x === "clip" || y === "hidden" || y === "clip") return { box: node.getBoundingClientRect(), owner: node };
  }
  return null;
}

interface Piece {
  element: Element;
  rect: DOMRect;
  text: string;
  media: boolean;
}

/** Every piece of visible text (one per element, as the box its words take) and every picture in the flow. */
function visiblePieces(doc: Document, view: Window): Piece[] {
  const pieces: Piece[] = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const byElement = new Map<Element, Piece>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    if (!text.trim()) continue;
    const element = node.parentElement;
    if (!element || element.closest("script, style, noscript, template, svg")) continue;
    const range = doc.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    const known = byElement.get(element);
    if (known) {
      const left = Math.min(known.rect.left, rect.left);
      const top = Math.min(known.rect.top, rect.top);
      known.rect = new DOMRect(left, top, Math.max(known.rect.right, rect.right) - left, Math.max(known.rect.bottom, rect.bottom) - top);
      known.text += text;
      continue;
    }
    const piece = { element, rect, text, media: false };
    byElement.set(element, piece);
    pieces.push(piece);
  }
  for (const element of Array.from(doc.body.querySelectorAll("img, video, canvas, svg, picture, iframe"))) {
    if (element.parentElement?.closest("svg")) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    pieces.push({ element, rect, text: element.getAttribute("alt") ?? "", media: true });
  }
  return pieces.filter((piece) => {
    const style = view.getComputedStyle(piece.element);
    return style.visibility !== "hidden" && style.display !== "none";
  });
}

const describe = (piece: Piece) => `${piece.media ? "picture" : "text"} ${piece.text.trim() ? `"${snippet(piece.text)}" ` : ""}(${nameOf(piece.element)})`;

/**
 * What does not fit on a laid-out page. `height` is the frame's for a fixed size (a slide, a post); a screen (app, web) has none,
 * since it grows with its content, and only its width is held to.
 */
export function findLayoutIssues(doc: Document, frame: { width: number; height?: number; kind: SectionKind }): LayoutIssue[] {
  const view = doc.defaultView;
  if (!view || !doc.body) return [];
  const { width, height, kind } = frame;
  const pieces = visiblePieces(doc, view);
  const issues: LayoutIssue[] = [];

  // Past the frame's edges.
  const past = { top: [] as Piece[], bottom: [] as Piece[], left: [] as Piece[], right: [] as Piece[] };
  let most = { top: 0, bottom: 0, left: 0, right: 0 };
  for (const piece of pieces) {
    const { rect } = piece;
    const over = {
      top: height === undefined ? 0 : -rect.top,
      bottom: height === undefined ? 0 : rect.bottom - height,
      left: -rect.left,
      right: rect.right - width,
    };
    if (!Object.values(over).some((amount) => amount > SLACK)) continue;
    if (outOfFlow(piece.element, view)) continue;
    // Inside a box that scrolls sideways (a row of chips), it is reachable, not lost.
    if (clippingBox(piece.element, view) === "scrolls") continue;
    for (const edge of ["top", "bottom", "left", "right"] as const) {
      if (over[edge] <= SLACK) continue;
      past[edge].push(piece);
      most = { ...most, [edge]: Math.max(most[edge], over[edge]) };
    }
  }
  const edgeWords = { top: "above the top edge", bottom: "below the bottom edge", left: "past the left edge", right: "past the right edge" };
  for (const edge of ["bottom", "right", "top", "left"] as const) {
    const list = past[edge];
    if (!list.length) continue;
    const amount = Math.ceil(most[edge]);
    const names = list
      .sort((a, b) => (edge === "bottom" ? b.rect.bottom - a.rect.bottom : edge === "right" ? b.rect.right - a.rect.right : 0))
      .slice(0, 3)
      .map(describe)
      .join(", ");
    if (height === undefined) {
      issues.push({ kind: "wide", detail: `content runs ${amount}px ${edgeWords[edge]} of the ${width}px screen (it would scroll sideways): ${names}` });
    } else {
      const size = `${width}×${height}`;
      issues.push({ kind: "overflow", detail: `content runs ${amount}px ${edgeWords[edge]} of the ${size} frame and is cut off: ${names}` });
    }
  }

  // Pressed against an edge: inside the frame, but in the margin every frame keeps clear. A story (9:16 social) keeps more clear at
  // the top and bottom, where the app's own bars and buttons cover the picture.
  if (height !== undefined) {
    const margin = edgeMarginPx(width, height);
    const story = kind === "social" && height / width >= 1.7;
    const keep = { top: story ? Math.round(height * STORY_SAFE.top) : margin, bottom: story ? Math.round(height * STORY_SAFE.bottom) : margin, left: margin, right: margin };
    const close = { top: [] as Piece[], bottom: [] as Piece[], left: [] as Piece[], right: [] as Piece[] };
    for (const piece of pieces) {
      if (piece.media || outOfFlow(piece.element, view)) continue;
      const gap = { top: piece.rect.top, bottom: height - piece.rect.bottom, left: piece.rect.left, right: width - piece.rect.right };
      for (const edge of ["top", "bottom", "left", "right"] as const) {
        // Past the edge is reported above; this is only what is inside, too close.
        if (gap[edge] >= -SLACK && gap[edge] < keep[edge] && !past[edge].includes(piece)) close[edge].push(piece);
      }
    }
    for (const edge of ["bottom", "top", "right", "left"] as const) {
      const list = close[edge];
      if (!list.length) continue;
      const nearest = Math.max(0, Math.floor(Math.min(...list.map((piece) => (edge === "top" ? piece.rect.top : edge === "bottom" ? height - piece.rect.bottom : edge === "left" ? piece.rect.left : width - piece.rect.right)))));
      const why = keep[edge] !== margin ? `inside the story's ${edge} ${keep[edge]}px, which the app's own bars cover` : `pressed against the ${edge} edge (keep at least ${margin}px clear), so it looks cut off`;
      issues.push({ kind: "edge", detail: `text is ${nearest}px from the ${edge} edge, ${why}: ${list.slice(0, 2).map(describe).join(", ")}` });
    }
  }

  // Cut off by its own box.
  const clippedBy = new Map<Element, { amount: number; pieces: Piece[] }>();
  for (const piece of pieces) {
    if (piece.media) continue;
    const clip = clippingBox(piece.element, view);
    if (clip === null || typeof clip === "string") continue;
    const { box, owner } = clip;
    const amount = Math.max(piece.rect.bottom - box.bottom, piece.rect.right - box.right, box.top - piece.rect.top, box.left - piece.rect.left);
    if (amount <= SLACK) continue;
    const entry = clippedBy.get(owner) ?? { amount: 0, pieces: [] };
    entry.amount = Math.max(entry.amount, amount);
    entry.pieces.push(piece);
    clippedBy.set(owner, entry);
  }
  for (const [owner, entry] of [...clippedBy].slice(0, 4)) {
    issues.push({
      kind: "clipped",
      detail: `text is cut off by its box ${nameOf(owner)} (overflow hidden), ${Math.ceil(entry.amount)}px of it is hidden: ${entry.pieces.slice(0, 2).map(describe).join(", ")}`,
    });
  }

  // Too small to read at this size.
  const floor = minReadablePx(kind, width);
  if (floor > 0) {
    const small = pieces.filter((piece) => {
      if (piece.media || piece.text.replace(/\s/g, "").length < 3) return false;
      return parseFloat(view.getComputedStyle(piece.element).fontSize) < floor - 0.5;
    });
    if (small.length) {
      const smallest = Math.min(...small.map((piece) => parseFloat(view.getComputedStyle(piece.element).fontSize)));
      issues.push({
        kind: "small",
        detail: `text as small as ${Math.round(smallest)}px, below the ${floor}px a ${width}×${height ?? ""} ${kind} needs to stay readable: ${small.slice(0, 3).map(describe).join(", ")}`,
      });
    }
  }
  return issues;
}

/** How each kind of design is made to fit, told to the agent with the issues it has to fix. */
export const FIT_RULES = `HOW TO FIX LAYOUT ISSUES (content that does not fit its frame): never by deleting content without saying so, never by shrinking text below the readable size the check gives, and never by hiding it (overflow hidden, display none). In this order:
- tighten first: smaller gaps, padding and margins, a shorter title line, fewer decorative blocks;
- then, per kind: slides → move the rest to a NEW slide right after it (next kanvas:order, renumber the ones after); documents → continue on a NEW page file after it (one file per page); social → a carousel continues on the next post, a single post or a story says less; banners → say less (one line of copy and the call to action), a banner never scrolls or wraps into more lines than it has room for;
- app and web screens may grow taller, never wider: let rows wrap (flex-wrap, min-width: 0, max-width: 100%), and give wide tables or chips their own horizontal scroll.
- stories (1080×1920): keep text and buttons out of the top 250px and the bottom 340px, where the app's own bars cover the picture.
- every fixed frame keeps its text a clear margin from each edge (the check says how much): text that touches the edge reads as cut off even when it fits.
After fixing, call mcp__kanvas__page_check again until it reports no issues (at most 3 rounds; then say what is left).`;
