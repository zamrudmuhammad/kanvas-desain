/**
 * Reads a laid-out HTML page into a flat list of drawing operations (boxes, gradients, shadows, lines of text, images,
 * SVGs). The page is loaded in a hidden iframe, so WebKit does the layout and the font loading; everything after that is
 * ours: `scenePainter.ts` draws the operations in WebGL.
 *
 * What is read: backgrounds (colour, linear and radial gradients, url images), borders, rounded corners, outer
 * box-shadows, overflow clipping, opacity, text per line, <img>, inline <svg>, <canvas>.
 * What is not: transforms other than what getBoundingClientRect already includes, filters, backdrop-filter, blend modes,
 * masks, clip-path, conic and repeating gradients, ::before/::after, inset shadows, text-shadow, form control values.
 */

import { inlineAssets } from "../preview/assetInline";
import { prepareFrameHtml } from "../preview/motion";

export type Rgba = [number, number, number, number];
export type Radii = [number, number, number, number];

export interface Clip {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

export interface Stop {
  pos: number;
  color: Rgba;
}

export interface Gradient {
  kind: "linear" | "radial";
  stops: Stop[];
  /** Linear: centre and 1/length-scaled direction. Radial: centre and 1/radii. All in page pixels. */
  a: [number, number, number, number];
}

interface Common {
  x: number;
  y: number;
  w: number;
  h: number;
  clip: Clip | null;
  opacity: number;
}

/** A gradient drawn as a repeating tile (background-size, -position and -repeat). */
export interface Tile {
  /** Where the first tile starts, and its size, in page pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  repeatX: boolean;
  repeatY: boolean;
}

export interface BoxOp extends Common {
  t: "box";
  /** Corner height over corner width when the corners are the same ellipse (border-radius: 50% on a box that is not square). */
  aspect?: number;
  tile?: Tile;
  radii: Radii;
  fill: Rgba | null;
  gradient: Gradient | null;
  border: { widths: [number, number, number, number]; color: Rgba } | null;
}

export interface ShadowOp extends Common {
  t: "shadow";
  aspect?: number;
  /** An inset shadow: drawn inside the box, from its edges. `x`,`y`,`w`,`h` are then the box itself. */
  inset?: { dx: number; dy: number; spread: number };
  radii: Radii;
  color: Rgba;
  /** Gaussian sigma in pixels. */
  sigma: number;
}

export interface TextOp extends Common {
  t: "text";
  text: string;
  font: string;
  color: Rgba;
  spacing: string;
}

/** A picture drawn from something that can be painted at any size (an SVG or a bitmap). */
export interface Raster {
  /** Natural size in CSS pixels. */
  width: number;
  height: number;
  /** Paints the picture into `ctx` filling width x height device pixels. */
  paint(ctx: CanvasRenderingContext2D, width: number, height: number): void;
  vector: boolean;
}

export interface ImageOp extends Common {
  t: "image";
  radii: Radii;
  raster: Raster;
  /** Part of the picture to show, as fractions (object-fit: cover crops, contain shows all). */
  uv: [number, number, number, number];
}

export type Op = BoxOp | ShadowOp | TextOp | ImageOp;

export interface Scene {
  width: number;
  height: number;
  ops: Op[];
  /** The hidden document: kept so text is drawn with the fonts it loaded. */
  frame: HTMLIFrameElement;
  /** Notes on what could not be read, for the console. */
  notes: string[];
  /** CSS the page uses that this reader cannot draw faithfully: the page should be photographed instead. */
  unsupported: string[];
  dispose(): void;
}

// ---------------------------------------------------------------------------------------------------------------------
// Colours

const TRANSPARENT: Rgba = [0, 0, 0, 0];
let colorProbe: CanvasRenderingContext2D | null = null;

export function parseColor(input: string): Rgba {
  const text = input.trim().toLowerCase();
  if (!text || text === "transparent") return TRANSPARENT;
  const match = text.match(/^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (match) {
    const channel = (value: string) => (value.endsWith("%") ? (parseFloat(value) * 255) / 100 : parseFloat(value));
    const alpha = match[4] === undefined ? 1 : match[4].endsWith("%") ? parseFloat(match[4]) / 100 : parseFloat(match[4]);
    return [channel(match[1]) / 255, channel(match[2]) / 255, channel(match[3]) / 255, alpha];
  }
  // Anything else (hex, names, color(display-p3 …)) is resolved by a canvas.
  colorProbe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!colorProbe) return TRANSPARENT;
  colorProbe.clearRect(0, 0, 1, 1);
  colorProbe.fillStyle = "#000";
  colorProbe.fillStyle = text;
  colorProbe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = colorProbe.getImageData(0, 0, 1, 1).data;
  return a === 0 ? TRANSPARENT : [r / 255, g / 255, b / 255, a / 255];
}

const premultiply = (c: Rgba): Rgba => [c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]];
export const premult = premultiply;

// ---------------------------------------------------------------------------------------------------------------------
// Gradients

/** Splits on commas that are not inside parentheses. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

/** The functions of a `background-image` value, in order. */
function layersOf(value: string): string[] {
  return value === "none" ? [] : splitTop(value);
}

function argsOf(layer: string): string[] {
  return splitTop(layer.slice(layer.indexOf("(") + 1, layer.lastIndexOf(")")));
}

function parseStops(args: string[], length: number): Stop[] | null {
  const raw: { color: Rgba; pos: number | null }[] = [];
  for (const arg of args) {
    const color = arg.match(/^(rgba?\([^)]*\)|#[0-9a-f]+|color\([^)]*\)|[a-z]+)\s*(.*)$/i);
    if (!color) continue;
    const rest = color[2].trim();
    const parsed = parseColor(color[1]);
    const positions = rest ? rest.split(/\s+/) : [];
    if (positions.length === 0) raw.push({ color: parsed, pos: null });
    for (const position of positions) {
      const value = position.endsWith("%") ? parseFloat(position) / 100 : position.endsWith("px") ? parseFloat(position) / length : NaN;
      raw.push({ color: parsed, pos: Number.isFinite(value) ? value : null });
    }
  }
  if (raw.length < 2) return null;
  if (raw[0].pos === null) raw[0].pos = 0;
  if (raw[raw.length - 1].pos === null) raw[raw.length - 1].pos = 1;
  let last = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].pos === null) continue;
    raw[i].pos = Math.max(raw[i].pos as number, raw[last].pos as number);
    if (i - last > 1) {
      for (let j = last + 1; j < i; j++) {
        raw[j].pos = (raw[last].pos as number) + (((raw[i].pos as number) - (raw[last].pos as number)) * (j - last)) / (i - last);
      }
    }
    last = i;
  }
  // `transparent` fades to the colour next to it, not to black.
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i].color;
    if (c[3] === 0 && c[0] === 0 && c[1] === 0 && c[2] === 0) {
      const near = raw[i + 1] ?? raw[i - 1];
      if (near) raw[i].color = [near.color[0], near.color[1], near.color[2], 0];
    }
  }
  return raw.map((stop) => ({ pos: stop.pos as number, color: stop.color }));
}

function linearGradient(layer: string, x: number, y: number, w: number, h: number): Gradient | null {
  const args = argsOf(layer);
  let angle = 180;
  let first = args[0];
  if (/^(-?[\d.]+)deg$/.test(first)) {
    angle = parseFloat(first);
    args.shift();
  } else if (/^to\s/.test(first)) {
    const words = first.split(/\s+/).slice(1);
    const sx = words.includes("right") ? 1 : words.includes("left") ? -1 : 0;
    const sy = words.includes("bottom") ? 1 : words.includes("top") ? -1 : 0;
    angle = sx !== 0 && sy !== 0 ? (Math.atan2(sx * h, -sy * w) * 180) / Math.PI : sx > 0 ? 90 : sx < 0 ? 270 : sy < 0 ? 0 : 180;
    args.shift();
  } else if (/^-?[\d.]+(turn|rad|grad)$/.test(first)) {
    const value = parseFloat(first);
    angle = first.endsWith("turn") ? value * 360 : first.endsWith("rad") ? (value * 180) / Math.PI : value * 0.9;
    args.shift();
  }
  first = "";
  const rad = (angle * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const length = Math.abs(w * dx) + Math.abs(h * dy) || 1;
  const stops = parseStops(args, length);
  if (!stops) return null;
  return { kind: "linear", stops, a: [x + w / 2, y + h / 2, dx / length, dy / length] };
}

function radialGradient(layer: string, x: number, y: number, w: number, h: number): Gradient | null {
  const args = argsOf(layer);
  let cx = x + w / 2;
  let cy = y + h / 2;
  let circle = false;
  let size = "farthest-corner";
  let explicit: number[] = [];
  const head = args[0];
  if (head && !/^(rgba?\(|#|color\()/i.test(head) && !/^[a-z]+\s+[\d.]+%$/i.test(head)) {
    args.shift();
    const [shapeSize, at] = head.split(/\s+at\s+/);
    const words = shapeSize.split(/\s+/).filter(Boolean);
    for (const word of words) {
      if (word === "circle") circle = true;
      else if (word === "ellipse") circle = false;
      else if (/closest|farthest/.test(word)) size = word;
      else if (/px$/.test(word)) explicit.push(parseFloat(word));
      else if (word.endsWith("%")) explicit.push((parseFloat(word) / 100) * (explicit.length === 0 ? w : h));
    }
    if (at) {
      const place = (word: string, extent: number, origin: number, horizontal: boolean) => {
        if (word === "center") return origin + extent / 2;
        if (word === (horizontal ? "left" : "top")) return origin;
        if (word === (horizontal ? "right" : "bottom")) return origin + extent;
        if (word.endsWith("%")) return origin + (parseFloat(word) / 100) * extent;
        if (word.endsWith("px")) return origin + parseFloat(word);
        return origin + extent / 2;
      };
      const [a, b] = at.trim().split(/\s+/);
      const keywordY = a === "top" || a === "bottom";
      const px = keywordY ? b ?? "center" : a;
      const py = keywordY ? a : b ?? "center";
      cx = place(px, w, x, true);
      cy = place(py, h, y, false);
    }
  }
  const left = cx - x;
  const top = cy - y;
  const right = w - left;
  const bottom = h - top;
  let rx: number;
  let ry: number;
  if (explicit.length >= 2) {
    [rx, ry] = explicit;
  } else if (explicit.length === 1) {
    rx = ry = explicit[0];
  } else if (size === "closest-side") {
    rx = Math.min(left, right);
    ry = Math.min(top, bottom);
    if (circle) rx = ry = Math.min(rx, ry);
  } else if (size === "farthest-side") {
    rx = Math.max(left, right);
    ry = Math.max(top, bottom);
    if (circle) rx = ry = Math.max(rx, ry);
  } else if (size === "closest-corner") {
    rx = Math.min(left, right) * Math.SQRT2;
    ry = Math.min(top, bottom) * Math.SQRT2;
    if (circle) rx = ry = Math.hypot(Math.min(left, right), Math.min(top, bottom));
  } else {
    rx = Math.max(left, right) * Math.SQRT2;
    ry = Math.max(top, bottom) * Math.SQRT2;
    if (circle) rx = ry = Math.hypot(Math.max(left, right), Math.max(top, bottom));
  }
  rx = Math.max(rx, 0.01);
  ry = Math.max(ry, 0.01);
  const stops = parseStops(args, rx);
  if (!stops) return null;
  return { kind: "radial", stops, a: [cx, cy, 1 / rx, 1 / ry] };
}

// ---------------------------------------------------------------------------------------------------------------------
// Pictures

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image failed"));
    image.src = src;
  });

function rasterOfImage(image: CanvasImageSource, width: number, height: number, vector: boolean): Raster {
  return {
    width,
    height,
    vector,
    paint(ctx, w, h) {
      ctx.drawImage(image, 0, 0, w, h);
    },
  };
}

/** Presentation properties that inherit: copied only where an element differs from its parent (or at the root). */
const SVG_INHERITED = [
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin",
  "stroke-dasharray", "stroke-dashoffset", "stroke-miterlimit", "color", "font-family", "font-size", "font-weight",
  "font-style", "letter-spacing", "text-anchor", "dominant-baseline", "visibility",
];
/** Properties that do not inherit: copied unless they are at their initial value. */
const SVG_OWN: [string, string][] = [["opacity", "1"], ["stop-color", ""], ["stop-opacity", "1"], ["display", "inline"], ["mix-blend-mode", "normal"]];

/** An inline <svg> as a standalone image: computed styles are written onto the clone, because page CSS does not follow it. */
async function rasterOfSvg(svg: SVGSVGElement, width: number, height: number): Promise<Raster | null> {
  const doc = svg.ownerDocument;
  const view = doc.defaultView;
  if (!view) return null;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const sources = [svg, ...Array.from(svg.querySelectorAll("*"))];
  const copies = [clone, ...Array.from(clone.querySelectorAll("*"))];
  sources.forEach((source, index) => {
    const copy = copies[index];
    if (!copy) return;
    const style = view.getComputedStyle(source);
    const parent = source === svg || !source.parentElement ? null : view.getComputedStyle(source.parentElement);
    let inline = copy.getAttribute("style") ?? "";
    for (const prop of SVG_INHERITED) {
      const value = style.getPropertyValue(prop);
      if (value && (!parent || parent.getPropertyValue(prop) !== value)) inline += `;${prop}:${value}`;
    }
    for (const [prop, initial] of SVG_OWN) {
      const value = style.getPropertyValue(prop);
      if (value && value !== initial) inline += `;${prop}:${value}`;
    }
    copy.setAttribute("style", inline);
  });
  // <use> pointing at a symbol outside this svg (a sprite) needs that symbol along.
  const defs = doc.createElementNS("http://www.w3.org/2000/svg", "defs");
  clone.querySelectorAll("use").forEach((use) => {
    const href = use.getAttribute("href") ?? use.getAttribute("xlink:href");
    if (!href?.startsWith("#") || clone.querySelector(href)) return;
    const target = doc.getElementById(href.slice(1));
    if (target) defs.appendChild(target.cloneNode(true));
  });
  if (defs.childNodes.length) clone.insertBefore(defs, clone.firstChild);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  if (!clone.getAttribute("viewBox") && svg.viewBox?.baseVal?.width) {
    const box = svg.viewBox.baseVal;
    clone.setAttribute("viewBox", `${box.x} ${box.y} ${box.width} ${box.height}`);
  }
  const markup = new XMLSerializer().serializeToString(clone);
  try {
    const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`);
    return rasterOfImage(image, width, height, true);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The walk

const px = (value: string) => parseFloat(value) || 0;

/** The four corners as (horizontal, vertical) radii in pixels. */
function cornerPairs(style: CSSStyleDeclaration, w: number, h: number): [number, number][] {
  const across = (value: string, extent: number) => (value.endsWith("%") ? (parseFloat(value) / 100) * extent : px(value));
  return ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"].map((name) => {
    const parts = style.getPropertyValue(name).trim().split(/\s+/);
    const horizontal = parts[0] ?? "0";
    return [across(horizontal, w), across(parts[1] ?? horizontal, h)] as [number, number];
  });
}

/** The corners are one ellipse that is not a circle (border-radius: 50% on a box that is not square): its width and height. */
function uniformEllipse(pairs: [number, number][]): [number, number] | null {
  const [rx, ry] = pairs[0];
  if (Math.abs(rx - ry) < 0.5) return null;
  return pairs.every(([x, y]) => Math.abs(x - rx) < 0.5 && Math.abs(y - ry) < 0.5) ? [rx, ry] : null;
}

function radiiOf(style: CSSStyleDeclaration, w: number, h: number): Radii {
  const pairs = cornerPairs(style, w, h);
  const ellipse = uniformEllipse(pairs);
  if (ellipse) {
    // The corners keep their horizontal radius; the shader squeezes the other direction (see `aspectOf`).
    const f = Math.min(1, w / (2 * ellipse[0] || Infinity), h / (2 * ellipse[1] || Infinity));
    const r = ellipse[0] * f;
    return [r, r, r, r];
  }
  // Mixed corners: a circular corner with the smaller of the two radii.
  let r = pairs.map(([x, y]) => Math.min(x, y)) as Radii;
  const f = Math.min(1, w / (r[0] + r[1] || Infinity), w / (r[3] + r[2] || Infinity), h / (r[0] + r[3] || Infinity), h / (r[1] + r[2] || Infinity));
  if (f < 1) r = r.map((v) => v * f) as Radii;
  return r;
}

/** Height over width of the corners when they are one ellipse (1 for circular corners). */
function aspectOf(style: CSSStyleDeclaration, w: number, h: number): number {
  const ellipse = uniformEllipse(cornerPairs(style, w, h));
  return ellipse ? ellipse[1] / ellipse[0] : 1;
}

const intersectClip = (clip: Clip | null, x: number, y: number, w: number, h: number, r: number): Clip => {
  if (!clip) return { x, y, w, h, r };
  const nx = Math.max(clip.x, x);
  const ny = Math.max(clip.y, y);
  const right = Math.min(clip.x + clip.w, x + w);
  const bottom = Math.min(clip.y + clip.h, y + h);
  const sameAsNew = nx === x && ny === y && right === x + w && bottom === y + h;
  return { x: nx, y: ny, w: Math.max(0, right - nx), h: Math.max(0, bottom - ny), r: sameAsNew ? r : r > 0 && nx === clip.x && ny === clip.y ? clip.r : 0 };
};

const visibleIn = (clip: Clip | null, x: number, y: number, w: number, h: number) =>
  !clip || (x < clip.x + clip.w && x + w > clip.x && y < clip.y + clip.h && y + h > clip.y && clip.w > 0 && clip.h > 0);

interface WalkState {
  view: Window;
  doc: Document;
  ops: Op[];
  notes: string[];
  unsupported: Set<string>;
  pending: Promise<void>[];
  count: number;
  /** Colour for text clipped to a gradient (background-clip: text), which we cannot draw as a gradient. */
  textFill: Rgba | null;
  propagated: Element | null;
}

const MAX_OPS = 60000;

function stackKey(style: CSSStyleDeclaration): number {
  if (style.position === "static") return style.float !== "none" ? 0.25 : 0;
  const z = parseInt(style.zIndex, 10);
  return Number.isFinite(z) ? (z < 0 ? z : z + 0.5) : 0.5;
}

function textOps(node: Text, parentStyle: CSSStyleDeclaration, state: WalkState, clip: Clip | null, opacity: number) {
  const { doc } = state;
  const raw = node.data;
  if (!raw.trim()) return;
  const style = parentStyle;
  if (style.visibility === "hidden") return;
  const transform = (s: string) =>
    style.textTransform === "uppercase" ? s.toUpperCase() : style.textTransform === "lowercase" ? s.toLowerCase() : style.textTransform === "capitalize" ? s.replace(/(^|\s)(\S)/g, (_m, a, b) => a + b.toUpperCase()) : s;
  const preserve = style.whiteSpace === "pre" || style.whiteSpace === "pre-wrap" || style.whiteSpace === "break-spaces";
  const color = state.textFill ?? parseColor(style.getPropertyValue("-webkit-text-fill-color") || style.color);
  if (color[3] === 0) return;
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const spacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;

  const range = doc.createRange();
  const emit = (text: string, x: number, y: number, w: number, h: number) => {
    const shown = transform(text);
    if (!shown.trim() || w <= 0 || h <= 0 || !visibleIn(clip, x, y, w, h)) return;
    if (state.count++ > MAX_OPS) return;
    state.ops.push({ t: "text", x, y, w, h, text: shown, font, color, spacing, clip, opacity });
  };

  range.selectNodeContents(node);
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
  if (rects.length === 0) return;
  const collapse = (s: string) => (preserve ? s.replace(/\n/g, " ") : s.replace(/\s+/g, " "));
  if (rects.length === 1) {
    const r = rects[0];
    // A leading space (after an inline element: "<b>Hi?</b> Pada") is inside the box but not in the drawn text, so the text starts at its first letter.
    let left = r.left;
    const lead = raw.length - raw.trimStart().length;
    if (lead > 0) {
      range.setStart(node, lead);
      range.setEnd(node, lead + 1);
      const first = range.getClientRects()[0];
      if (first && first.left > r.left && first.left < r.right) left = first.left;
    }
    emit(collapse(raw).replace(/^ /, "").replace(/ $/, ""), left, r.top, r.right - left, r.height);
    return;
  }
  // Several lines: find where each begins, by measuring characters.
  type Line = { text: string; left: number; right: number; top: number; bottom: number };
  const lines: Line[] = [];
  let current: Line | null = null;
  for (let i = 0; i < raw.length; i++) {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const box = range.getClientRects()[0];
    if (!box || (box.width === 0 && box.height === 0)) continue;
    const ch = raw[i] === "\n" ? " " : raw[i];
    if (!current || box.top > current.bottom - box.height * 0.5 || box.bottom < current.top + box.height * 0.5) {
      current = { text: "", left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      lines.push(current);
    }
    if (ch === " " && box.width === 0) continue;
    // The line begins at its first letter, not at a space that is stripped from the drawn text.
    if (current.text.trim() === "" && ch !== " ") current.left = box.left;
    current.text += ch;
    current.left = Math.min(current.left, box.left);
    current.right = Math.max(current.right, box.right);
    current.top = Math.min(current.top, box.top);
    current.bottom = Math.max(current.bottom, box.bottom);
  }
  for (const line of lines) emit(line.text.replace(/^ +/, "").replace(/ +$/, ""), line.left + (line.text.startsWith(" ") ? 0 : 0), line.top, line.right - line.left, line.bottom - line.top);
}

const isNone = (value: string | null | undefined) => !value || value === "none" || value === "normal" || value === "auto";

/** Notes anything on `el` that the painter cannot reproduce exactly. */
function inspect(el: Element, style: CSSStyleDeclaration, state: WalkState) {
  const { view } = state;
  const flag = (reason: string) => state.unsupported.add(reason);
  const tag = el.tagName.toLowerCase();
  const hasText = !!el.textContent?.trim();
  if (tag === "video" || tag === "iframe" || tag === "object" || tag === "embed") flag(tag);
  if ((tag === "input" && (el as HTMLInputElement).type !== "hidden") || tag === "textarea" || tag === "select") flag("form control");
  if (!isNone(style.filter)) flag("filter");
  if (!isNone(style.getPropertyValue("backdrop-filter")) || !isNone(style.getPropertyValue("-webkit-backdrop-filter"))) flag("backdrop-filter");
  if (!isNone(style.getPropertyValue("-webkit-mask-image")) || !isNone(style.getPropertyValue("mask-image")) || !isNone(style.getPropertyValue("mask"))) flag("mask");
  if (!isNone(style.clipPath)) flag("clip-path");
  if (!isNone(style.mixBlendMode) && style.mixBlendMode !== "normal") flag("mix-blend-mode");
  if (style.transform !== "none") {
    try {
      const m = new DOMMatrix(style.transform);
      if (Math.abs(m.a - 1) > 1e-3 || Math.abs(m.d - 1) > 1e-3 || Math.abs(m.b) > 1e-3 || Math.abs(m.c) > 1e-3) flag("transform");
    } catch {
      flag("transform");
    }
  }
  if (!isNone(style.textShadow) && hasText) flag("text-shadow");
  if (style.outlineStyle !== "none" && px(style.outlineWidth) > 0) flag("outline");
  if (!isNone(style.borderImageSource)) flag("border-image");
  const sides = [
    [style.borderTopStyle, style.borderTopWidth, style.borderTopColor],
    [style.borderRightStyle, style.borderRightWidth, style.borderRightColor],
    [style.borderBottomStyle, style.borderBottomWidth, style.borderBottomColor],
    [style.borderLeftStyle, style.borderLeftWidth, style.borderLeftColor],
  ].filter(([kind, width]) => kind !== "none" && kind !== "hidden" && px(width) > 0);
  if (sides.some(([kind]) => kind !== "solid")) flag("border style");
  if (new Set(sides.map(([, , color]) => color)).size > 1) flag("border colours");
  {
    // Corners that are not all the same circle or the same ellipse are drawn as circles: flag them.
    const r = el.getBoundingClientRect();
    const pairs = cornerPairs(style, r.width, r.height);
    const same = pairs.every(([x, y]) => Math.abs(x - pairs[0][0]) < 0.5 && Math.abs(y - pairs[0][1]) < 0.5);
    const circles = pairs.every(([x, y]) => Math.abs(x - y) < 0.5);
    if (!same && !circles) flag("elliptical radius");
  }
  if (hasText) {
    if (style.textDecorationLine !== "none") flag("text-decoration");
    if (style.textAlign === "justify") flag("justified text");
    if (style.wordSpacing !== "normal" && px(style.wordSpacing) !== 0) flag("word-spacing");
    if (style.fontVariantCaps !== "normal") flag("small caps");
    if (style.direction === "rtl") flag("rtl text");
    if (style.writingMode !== "horizontal-tb") flag("vertical text");
    if (px(style.getPropertyValue("-webkit-text-stroke-width")) > 0) flag("text stroke");
    if (style.textOverflow === "ellipsis" && (el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth + 1) flag("ellipsis");
    if (!isNone(style.getPropertyValue("-webkit-line-clamp"))) flag("line-clamp");
  }
  if (style.display === "list-item" && style.listStyleType !== "none" && hasText) flag("list marker");
  for (const pseudo of ["::before", "::after"]) {
    const after = view.getComputedStyle(el, pseudo);
    const content = after.content;
    if (!content || content === "none" || content === "normal" || after.display === "none") continue;
    // An absolutely positioned pseudo-element has been turned into a real element before the walk (see materialisePseudos).
    if (after.position === "absolute" || after.position === "fixed") continue;
    const paints =
      parseColor(after.backgroundColor)[3] > 0 ||
      !isNone(after.backgroundImage) ||
      (after.borderTopStyle !== "none" && px(after.borderTopWidth) > 0) ||
      !isNone(after.boxShadow) ||
      content.replace(/^["']|["']$/g, "").length > 0;
    if (paints) flag(`${pseudo} content`);
  }
}

function walk(el: Element, state: WalkState, clip: Clip | null, inherited: number) {
  if (state.count > MAX_OPS) return;
  const { view, ops } = state;
  const style = view.getComputedStyle(el);
  if (style.display === "none") return;
  const tag = el.tagName.toLowerCase();
  if (tag === "script" || tag === "style" || tag === "head" || tag === "link" || tag === "meta" || tag === "noscript") return;

  inspect(el, style, state);
  const rect = el.getBoundingClientRect();
  const opacity = inherited * (parseFloat(style.opacity) || (style.opacity === "0" ? 0 : 1));
  if (opacity <= 0.001) return;
  const { left: x, top: y, width: w, height: h } = rect;
  const hidden = style.visibility === "hidden";
  const radii = radiiOf(style, w, h);
  let textFill = state.textFill;

  if (!hidden && w > 0 && h > 0 && visibleIn(clip, x, y, w, h)) {
    // Outer box-shadows, last in the list at the bottom.
    const aspect = aspectOf(style, w, h);
    const insets: ShadowOp[] = [];
    if (style.boxShadow && style.boxShadow !== "none") {
      const shadows = splitTop(style.boxShadow).reverse();
      for (const shadow of shadows) {
        if (/\binset\b/.test(shadow)) {
          const colorIn = shadow.match(/rgba?\([^)]*\)|#[0-9a-f]+|color\([^)]*\)/i);
          const nums = shadow.replace(colorIn?.[0] ?? "", "").replace(/\binset\b/, "").trim().split(/\s+/).map(parseFloat);
          const [dx = 0, dy = 0, blurIn = 0, spreadIn = 0] = nums;
          const colorI = colorIn ? parseColor(colorIn[0]) : parseColor(style.color);
          if (colorI[3] > 0) {
            insets.push({ t: "shadow", x, y, w, h, radii, aspect, color: colorI, sigma: Math.max(blurIn / 2, 0.01), inset: { dx, dy, spread: spreadIn }, clip, opacity });
          }
          continue;
        }
        const colorMatch = shadow.match(/rgba?\([^)]*\)|#[0-9a-f]+|color\([^)]*\)/i);
        const lengths = shadow.replace(colorMatch?.[0] ?? "", "").trim().split(/\s+/).map(parseFloat);
        const [ox = 0, oy = 0, blur = 0, spread = 0] = lengths;
        const color = colorMatch ? parseColor(colorMatch[0]) : parseColor(style.color);
        if (color[3] === 0) continue;
        const r = radii.map((v) => Math.max(0, v + spread)) as Radii;
        const sx = x + ox - spread;
        const sy = y + oy - spread;
        const sw = w + spread * 2;
        const sh = h + spread * 2;
        if (!visibleIn(clip, sx - blur * 1.5, sy - blur * 1.5, sw + blur * 3, sh + blur * 3)) continue;
        state.count++;
        ops.push({ t: "shadow", x: sx, y: sy, w: sw, h: sh, radii: r, aspect, color, sigma: Math.max(blur / 2, 0.01), clip, opacity });
      }
    }

    const bgClipText = (style.getPropertyValue("-webkit-background-clip") || style.getPropertyValue("background-clip")) === "text";
    const isPropagated = state.propagated === el;
    const bg = parseColor(style.backgroundColor);
    const layers = layersOf(style.backgroundImage);
    if (bgClipText) {
      // Gradient text: draw the text in the gradient's middle colour (a gradient inside glyphs is not supported).
      const gradient = layers[0]?.startsWith("linear") ? linearGradient(layers[0], x, y, w, h) : layers[0]?.startsWith("radial") ? radialGradient(layers[0], x, y, w, h) : null;
      if (gradient) {
        const mid = gradient.stops[Math.floor(gradient.stops.length / 2)].color;
        textFill = [mid[0], mid[1], mid[2], mid[3] || 1];
        state.notes.push("background-clip:text drawn flat");
      }
    } else if (!isPropagated) {
      const borders: [number, number, number, number] = [
        style.borderTopStyle === "none" ? 0 : px(style.borderTopWidth),
        style.borderRightStyle === "none" ? 0 : px(style.borderRightWidth),
        style.borderBottomStyle === "none" ? 0 : px(style.borderBottomWidth),
        style.borderLeftStyle === "none" ? 0 : px(style.borderLeftWidth),
      ];
      const borderColor = (() => {
        const sides: [number, string][] = [
          [borders[0], style.borderTopColor],
          [borders[1], style.borderRightColor],
          [borders[2], style.borderBottomColor],
          [borders[3], style.borderLeftColor],
        ];
        const side = sides.find(([width]) => width > 0);
        return side ? parseColor(side[1]) : TRANSPARENT;
      })();
      const hasBorder = borders.some((b) => b > 0) && borderColor[3] > 0;
      const paintBox = (box: Partial<BoxOp>) => {
        if (state.count++ > MAX_OPS) return;
        ops.push({ t: "box", x, y, w, h, radii, aspect, fill: null, gradient: null, border: null, clip, opacity, ...box });
      };
      // Colour first, then image layers from the last (bottom) to the first (top), then the border over everything.
      if (bg[3] > 0) paintBox({ fill: bg });
      const sizes = splitTop(style.backgroundSize);
      const positions = splitTop(style.backgroundPosition);
      const repeats = splitTop(style.backgroundRepeat);
      const originX = x + px(style.borderLeftWidth);
      const originY = y + px(style.borderTopWidth);
      /** The tile of the layer at `index` (the layers of CSS are listed top first, and the size lists repeat). */
      const tileOf = (index: number): { tile: Tile | null; ok: boolean } => {
        const size = (sizes[index % sizes.length] ?? "auto").trim();
        const position = (positions[index % positions.length] ?? "0% 0%").trim();
        const repeat = (repeats[index % repeats.length] ?? "repeat").trim();
        const fills = /^(auto|auto auto|100%|100% 100%|cover|contain)$/.test(size);
        // A tile as big as the box shows no repetition and no offset.
        if (fills) return { tile: null, ok: true };
        if (/\bspace\b|\bround\b/.test(repeat)) return { tile: null, ok: false };
        const [sw = "auto", sh = sw] = size.split(/\s+/);
        const length = (value: string, whole: number) => (value === "auto" ? whole : value.endsWith("%") ? (parseFloat(value) / 100) * whole : px(value));
        const tw = length(sw, w);
        const th = length(sh, h);
        if (!(tw > 0 && th > 0)) return { tile: null, ok: false };
        const [pxv = "0%", pyv = "0%"] = position.split(/\s+/);
        const place = (value: string, whole: number, tileSize: number) => {
          if (value === "left" || value === "top") return 0;
          if (value === "center") return (whole - tileSize) / 2;
          if (value === "right" || value === "bottom") return whole - tileSize;
          return value.endsWith("%") ? (parseFloat(value) / 100) * (whole - tileSize) : px(value);
        };
        const hx = pxv === "top" || pxv === "bottom" ? pyv : pxv;
        const hy = pxv === "top" || pxv === "bottom" ? pxv : pyv;
        const repeatX = repeat === "repeat" || repeat === "repeat-x" || repeat.startsWith("repeat repeat") || repeat === "repeat no-repeat";
        const repeatY = repeat === "repeat" || repeat === "repeat-y" || repeat.startsWith("repeat repeat") || repeat === "no-repeat repeat";
        return {
          tile: { x: originX + place(hx, w - px(style.borderLeftWidth) - px(style.borderRightWidth), tw), y: originY + place(hy, h - px(style.borderTopWidth) - px(style.borderBottomWidth), th), w: tw, h: th, repeatX, repeatY },
          ok: true,
        };
      };
      for (let layerIndex = layers.length - 1; layerIndex >= 0; layerIndex--) {
        const layer = layers[layerIndex];
        const { tile, ok } = /gradient\(/.test(layer) ? tileOf(layerIndex) : { tile: null, ok: true };
        if (!ok) state.unsupported.add("background-size");
        const gx = tile ? 0 : x;
        const gy = tile ? 0 : y;
        const gw = tile ? tile.w : w;
        const gh = tile ? tile.h : h;
        if (layer.startsWith("linear-gradient(")) {
          const gradient = linearGradient(layer, gx, gy, gw, gh);
          if (gradient) paintBox({ gradient, tile: tile ?? undefined });
        } else if (layer.startsWith("radial-gradient(")) {
          const gradient = radialGradient(layer, gx, gy, gw, gh);
          if (gradient) paintBox({ gradient, tile: tile ?? undefined });
        } else if (layer.startsWith("url(")) {
          const url = layer.slice(4, -1).replace(/^["']|["']$/g, "");
          const size = style.backgroundSize;
          state.pending.push(
            loadImage(url)
              .then((image) => {
                const iw = image.naturalWidth || w;
                const ih = image.naturalHeight || h;
                const fit = size === "cover" ? Math.max(w / iw, h / ih) : size === "contain" ? Math.min(w / iw, h / ih) : 1;
                const dw = size === "cover" || size === "contain" ? iw * fit : iw;
                const dh = size === "cover" || size === "contain" ? ih * fit : ih;
                if (dw <= 0 || dh <= 0) return;
                const vector = /svg/i.test(url);
                const raster = rasterOfImage(image, iw, ih, vector);
                const ix = x + (w - dw) / 2;
                const iy = y + (h - dh) / 2;
                // Crop to the box: the uv window is the part of the picture inside it.
                const u0 = Math.max(0, (x - ix) / dw);
                const v0 = Math.max(0, (y - iy) / dh);
                const u1 = Math.min(1, (x + w - ix) / dw);
                const v1 = Math.min(1, (y + h - iy) / dh);
                const qx = Math.max(x, ix);
                const qy = Math.max(y, iy);
                const qw = Math.min(x + w, ix + dw) - qx;
                const qh = Math.min(y + h, iy + dh) - qy;
                if (qw > 0 && qh > 0) {
                  const index = ops.indexOf(placeholder);
                  const real: ImageOp = { t: "image", x: qx, y: qy, w: qw, h: qh, radii, raster, uv: [u0, v0, u1, v1], clip, opacity };
                  if (index >= 0) ops[index] = real;
                }
              })
              .catch(() => {
                state.notes.push(`background image not loaded: ${url.slice(0, 40)}`);
                state.unsupported.add("background image");
              }),
          );
          const placeholder: BoxOp = { t: "box", x, y, w: 0, h: 0, radii, fill: null, gradient: null, border: null, clip, opacity };
          ops.push(placeholder);
        } else {
          state.notes.push(`background layer not supported: ${layer.slice(0, 24)}`);
          state.unsupported.add("background layer");
        }
      }
      if (hasBorder) paintBox({ border: { widths: borders, color: borderColor } });
      // Inset shadows sit above the background and below what is inside the box (the last one in the list is the lowest).
      for (const inset of insets) {
        state.count++;
        ops.push(inset);
      }
    }

    // Replaced content.
    if (tag === "img") {
      const image = el as HTMLImageElement;
      if (!image.complete || image.naturalWidth === 0) state.unsupported.add("broken image");
      if (image.complete && image.naturalWidth > 0) {
        const fit = style.objectFit;
        const iw = image.naturalWidth;
        const ih = image.naturalHeight;
        let qx = x, qy = y, qw = w, qh = h;
        let uv: [number, number, number, number] = [0, 0, 1, 1];
        if (fit === "cover") {
          const s = Math.max(w / iw, h / ih);
          const vw = w / (iw * s);
          const vh = h / (ih * s);
          uv = [(1 - vw) / 2, (1 - vh) / 2, (1 + vw) / 2, (1 + vh) / 2];
        } else if (fit === "contain" || fit === "scale-down") {
          const s = Math.min(w / iw, h / ih);
          qw = iw * s;
          qh = ih * s;
          qx = x + (w - qw) / 2;
          qy = y + (h - qh) / 2;
        }
        const src = image.currentSrc || image.src;
        const vector = /\.svg|image\/svg/i.test(src);
        state.count++;
        ops.push({ t: "image", x: qx, y: qy, w: qw, h: qh, radii, raster: rasterOfImage(image, iw, ih, vector), uv, clip, opacity });
      }
    } else if (tag === "svg") {
      const svg = el as unknown as SVGSVGElement;
      const placeholder: BoxOp = { t: "box", x, y, w: 0, h: 0, radii: [0, 0, 0, 0], fill: null, gradient: null, border: null, clip, opacity };
      ops.push(placeholder);
      state.pending.push(
        rasterOfSvg(svg, w, h).then((raster) => {
          if (!raster) {
            state.notes.push("an svg could not be read");
            state.unsupported.add("svg");
            return;
          }
          const index = ops.indexOf(placeholder);
          if (index >= 0) ops[index] = { t: "image", x, y, w, h, radii: [0, 0, 0, 0], raster, uv: [0, 0, 1, 1], clip, opacity };
        }),
      );
      return;
    } else if (tag === "canvas") {
      const canvas = el as HTMLCanvasElement;
      try {
        state.count++;
        ops.push({ t: "image", x, y, w, h, radii, raster: rasterOfImage(canvas, canvas.width, canvas.height, false), uv: [0, 0, 1, 1], clip, opacity });
      } catch {
        state.notes.push("a canvas could not be read");
        state.unsupported.add("canvas");
      }
    } else if (tag === "video") {
      state.notes.push("video not drawn");
    }
  }

  // Overflow clipping for what is inside.
  let childClip = clip;
  if ((style.overflowX !== "visible" || style.overflowY !== "visible") && w > 0 && h > 0) {
    const bt = px(style.borderTopWidth);
    const bl = px(style.borderLeftWidth);
    const br = px(style.borderRightWidth);
    const bb = px(style.borderBottomWidth);
    childClip = intersectClip(clip, x + bl, y + bt, w - bl - br, h - bt - bb, Math.max(0, radii[0] - Math.max(bt, bl)));
  }

  const nextState = textFill === state.textFill ? state : { ...state, textFill };
  // A web component draws its shadow tree, not its own children (iconify-icon keeps its svg there).
  const shadow = (el as HTMLElement).shadowRoot;
  const children = Array.from(shadow && shadow.childNodes.length ? shadow.childNodes : el.childNodes);
  const entries = children
    .map((child, index) => {
      if (child.nodeType === 1) return { child, index, key: stackKey(view.getComputedStyle(child as Element)) };
      return { child, index, key: 0 };
    })
    .filter((entry) => entry.child.nodeType === 1 || entry.child.nodeType === 3);
  entries.sort((a, b) => a.key - b.key || a.index - b.index);
  for (const { child } of entries) {
    if (child.nodeType === 3) textOps(child as Text, style, nextState, childClip, opacity);
    else walk(child as Element, nextState, childClip, opacity);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Loading

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A pseudo-element has no box of its own to measure. An absolutely positioned one (a glow, a ring, a decoration: the common
 * case) takes no room in the flow, so it can be replaced by a real element with the same computed style, placed where it
 * would have been (first or last child). In-flow ones are not handled: they are flagged by `inspect`.
 */
function materialisePseudos(doc: Document, win: Window & typeof globalThis) {
  const skip = new Set(["IMG", "INPUT", "BR", "HR", "VIDEO", "CANVAS", "SVG", "TEXTAREA", "SELECT", "IFRAME", "SCRIPT", "STYLE", "HEAD", "META", "LINK"]);
  const elements = Array.from(doc.body.querySelectorAll("*")).filter((el) => el instanceof win.HTMLElement && !skip.has(el.tagName));
  for (const el of elements) {
    for (const which of ["::before", "::after"] as const) {
      const cs = win.getComputedStyle(el, which);
      const content = cs.content;
      if (!content || content === "none" || content === "normal" || cs.display === "none") continue;
      if (cs.position !== "absolute" && cs.position !== "fixed") continue;
      const plain = content.match(/^"([\s\S]*)"$|^'([\s\S]*)'$/);
      const attr = content.match(/^attr\(([^)]+)\)$/);
      if (!plain && !attr) continue;
      const span = doc.createElement("span");
      span.setAttribute("data-kanvas-pseudo", which);
      span.textContent = plain ? (plain[1] ?? plain[2] ?? "") : (el.getAttribute(attr![1].trim()) ?? "");
      let css = "";
      for (let i = 0; i < cs.length; i++) {
        const name = cs.item(i);
        if (name === "content") continue;
        css += `${name}:${cs.getPropertyValue(name)};`;
      }
      span.style.cssText = css;
      // What the animation had reached is already in the values above; it must not start again on the copy.
      span.style.animation = "none";
      span.style.transition = "none";
      if (which === "::before") el.insertBefore(span, el.firstChild);
      else el.appendChild(span);
    }
  }
}

/** Loads the page in a hidden iframe `width` wide and reads it. Resolves when everything it needs has loaded. */
export async function extractScene(html: string, width: number, height: number): Promise<Scene> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // In the viewport but invisible: WebKit only runs a frame's observers and animations for frames it thinks are on screen.
  frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none;z-index:-1;`;
  frame.sandbox.add("allow-scripts", "allow-same-origin");
  frame.srcdoc = await inlineAssets(prepareFrameHtml(html));
  const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
  document.body.appendChild(frame);
  await loaded;
  const win = frame.contentWindow as Window & typeof globalThis;
  const doc = frame.contentDocument as Document;
  try {
    await Promise.race([doc.fonts.ready, sleep(4000)]);
  } catch {
    /* fonts are best effort */
  }
  await sleep(700);
  // Entrance animations end where they end; endless ones go back to their resting style.
  for (const animation of doc.getAnimations()) {
    try {
      const timing = animation.effect?.getComputedTiming();
      if (timing && timing.endTime === Infinity) animation.cancel();
      else animation.finish();
    } catch {
      try {
        animation.cancel();
      } catch {
        /* nothing to do */
      }
    }
  }
  await sleep(60);

  materialisePseudos(doc, win);
  const root = doc.documentElement;
  const body = doc.body;
  const state: WalkState = { view: win, doc, ops: [], notes: [], unsupported: new Set(), pending: [], count: 0, textFill: null, propagated: null };

  // The canvas takes the root's background, or the body's when the root has none.
  const rootBg = parseColor(win.getComputedStyle(root).backgroundColor);
  const bodyStyle = win.getComputedStyle(body);
  const canvasBg = rootBg[3] > 0 ? rootBg : parseColor(bodyStyle.backgroundColor);
  const canvasLayers = layersOf(rootBg[3] > 0 || win.getComputedStyle(root).backgroundImage !== "none" ? win.getComputedStyle(root).backgroundImage : bodyStyle.backgroundImage);
  if (rootBg[3] === 0) state.propagated = body;
  const full = { x: 0, y: 0, w: width, h: Math.max(height, root.scrollHeight) };
  if (canvasBg[3] > 0) state.ops.push({ t: "box", ...full, radii: [0, 0, 0, 0], fill: canvasBg, gradient: null, border: null, clip: null, opacity: 1 });
  for (const layer of [...canvasLayers].reverse()) {
    const gradient = layer.startsWith("linear-gradient(")
      ? linearGradient(layer, full.x, full.y, full.w, full.h)
      : layer.startsWith("radial-gradient(")
        ? radialGradient(layer, full.x, full.y, full.w, full.h)
        : null;
    if (gradient) state.ops.push({ t: "box", ...full, radii: [0, 0, 0, 0], fill: null, gradient, border: null, clip: null, opacity: 1 });
  }

  walk(root, state, null, 1);
  await Promise.all(state.pending);
  // Placeholders that never became images.
  const ops = state.ops.filter((op) => !(op.t === "box" && op.w === 0 && op.h === 0));

  // The document stays for its fonts, but stops costing layout.
  frame.style.display = "none";
  return {
    width,
    height,
    ops,
    frame,
    notes: Array.from(new Set(state.notes)),
    unsupported: Array.from(state.unsupported),
    dispose() {
      frame.remove();
    },
  };
}
