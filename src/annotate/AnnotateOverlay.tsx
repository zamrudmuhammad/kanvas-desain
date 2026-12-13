import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { Icon } from "../icons";

export type AnnotateMode = "element" | "region" | "draw";

export interface AnnotateRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AnnotateResult {
  file: File;
  label: string;
  description: string;
  photo?: File;
}

interface Stroke {
  points: { x: number; y: number }[];
}

/** An element already picked elsewhere (the star on a prototype element): the annotation starts with it selected. */
export interface AnnotateTarget {
  element: Element;
  /** Where it is on screen, in the app's own coordinates. */
  rect: AnnotateRect;
  label: string;
  frameTitle: string | null;
}

interface ElementHit {
  element: Element | null;
  rect: AnnotateRect | null;
  label: string;
  frameTitle: string | null;
  crossOrigin: boolean;
  iframe?: HTMLIFrameElement;
  innerX?: number;
  innerY?: number;
  crossOriginHit?: boolean;
}

interface AnnotateOverlayProps {
  defaultMode?: AnnotateMode;
  /** Starts with this element selected and closes itself once its request is attached. */
  initial?: AnnotateTarget | null;
  onClose: () => void;
  onAttach: (result: AnnotateResult) => Promise<void>;
  /** Pans the underlying Design canvas by screen pixels (for middle-click drag). */
  onPanBy?: (dx: number, dy: number) => void;
}

const MODES: { id: AnnotateMode; label: string }[] = [
  { id: "element", label: "Element" },
  { id: "region", label: "Region" },
  { id: "draw", label: "Drawing" },
];

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (el.id) return `${tag}#${el.id}`;
  const classes = Array.from(el.classList)
    .filter((name) => name && !name.startsWith("annotate-"))
    .slice(0, 2);
  return classes.length > 0 ? `${tag}.${classes.join(".")}` : tag;
}

const APP_UI_SELECTOR =
  ".chat, .chat-resizer, .sidebar, .page-dock, .canvas-hud, .design-toolbar, .frame-head, .dialog-backdrop, .account-menu, .ws-topbar, .ws-inspector";

function isInsideArtboardPanel(clientX: number, clientY: number): boolean {
  const stack = document.elementsFromPoint(clientX, clientY);
  for (const el of stack) {
    if (el.closest("[data-annotate-ui]")) continue;
    if (el.closest(APP_UI_SELECTOR)) return false;
    if (el.closest(".artboard-frame, .canvas, .ws-frame-wrap, .ws-stage, .repo-browser-stage")) return true;
    return false;
  }
  return false;
}

function findElementAt(clientX: number, clientY: number): ElementHit | null {
  if (!isInsideArtboardPanel(clientX, clientY)) return null;

  const iframes = Array.from(
    document.querySelectorAll<HTMLIFrameElement>("iframe.artboard-iframe, iframe.ws-iframe"),
  );
  for (let i = iframes.length - 1; i >= 0; i--) {
    const iframe = iframes[i];
    const ir = iframe.getBoundingClientRect();
    if (
      clientX < ir.left ||
      clientX > ir.right ||
      clientY < ir.top ||
      clientY > ir.bottom
    ) {
      continue;
    }

    try {
        const scaleX = ir.width / (iframe.offsetWidth || ir.width || 1);
        const scaleY = ir.height / (iframe.offsetHeight || ir.height || 1);
        const innerX = (clientX - ir.left) / scaleX;
        const innerY = (clientY - ir.top) / scaleY;
        const doc = iframe.contentDocument;
        if (doc) {
          const innerList = doc.elementsFromPoint(innerX, innerY);
          const inner =
            innerList.find((el) => el !== doc.documentElement && el !== doc.body) ??
            innerList.find((el) => el !== doc.documentElement);
          if (inner) {
            const er = inner.getBoundingClientRect();
            return {
              element: inner,
              rect: {
                x: ir.left + er.left * scaleX,
                y: ir.top + er.top * scaleY,
                width: Math.max(8, er.width * scaleX),
                height: Math.max(8, er.height * scaleY),
              },
              label: describeElement(inner),
              frameTitle: iframe.title || null,
              crossOrigin: false,
            };
          }
        }
      } catch {
        // Cross-origin URL frame: fall through to postMessage bridge.
      }

    const scaleX = ir.width / (iframe.offsetWidth || ir.width || 1);
    const scaleY = ir.height / (iframe.offsetHeight || ir.height || 1);
    return {
      element: null,
      rect: null,
      label: `${iframe.title || "URL frame"} (drag area untuk anotasi)`,
      frameTitle: iframe.title || null,
      crossOrigin: true,
      iframe,
      innerX: (clientX - ir.left) / scaleX,
      innerY: (clientY - ir.top) / scaleY,
    };
  }

  return null;
}

function strokesBounds(strokes: Stroke[]): AnnotateRect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const pt of stroke.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  const pad = 16;
  return {
    x: Math.max(0, minX - pad),
    y: Math.max(0, minY - pad),
    width: Math.max(40, maxX - minX + pad * 2),
    height: Math.max(40, maxY - minY + pad * 2),
  };
}

function copyComputedStyles(source: Element, target: Element) {
  const view = source.ownerDocument.defaultView;
  if (!view) return;
  const computed = view.getComputedStyle(source);
  const styleText = Array.from(computed)
    .map((prop) => `${prop}:${computed.getPropertyValue(prop)};`)
    .join("");
  if (target instanceof HTMLElement || target instanceof SVGElement) {
    target.setAttribute("style", styleText);
  }
  const srcChildren = source.children;
  const tgtChildren = target.children;
  for (let i = 0; i < srcChildren.length && i < tgtChildren.length; i++) {
    copyComputedStyles(srcChildren[i], tgtChildren[i]);
  }
}

async function rasterizeElement(el: Element, width: number, height: number): Promise<HTMLImageElement | null> {
  try {
    const clone = el.cloneNode(true) as Element;
    copyComputedStyles(el, clone);
    const serialized = new XMLSerializer().serializeToString(clone);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width)}" height="${Math.ceil(height)}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml">${serialized}</div></foreignObject></svg>`;
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("SVG rasterize failed"));
      img.src = url;
    });
    return img;
  } catch {
    return null;
  }
}

const isDesktopApp = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * The element as the page shows it, photographed by the app's own page engine (the one the Design canvas uses): real pixels, with
 * the page's fonts, images and CSS. It is the page's current state, edits made in place included, without the editor's own parts
 * (the hover box). Null when that is not possible (not the desktop app, or not an element of a prototype frame).
 *
 * Drawing the element as an SVG `foreignObject` is not used: WebKit marks the canvas as tainted with it, so the picture cannot be
 * exported and the attachment came out as a bare card.
 */
async function photographElement(element: Element): Promise<ImageBitmap | null> {
  if (!isDesktopApp()) return null;
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  if (!win || doc === document || !win.frameElement) return null;
  // The page is photographed at its own size: a page shown zoomed (a fixed-size slide fitted to the screen) is taken back to 100%.
  const zoom = Number(doc.documentElement.style.zoom) || 1;
  const root = doc.documentElement.cloneNode(true) as HTMLElement;
  root.style.zoom = "";
  root.querySelectorAll<HTMLElement>("*").forEach((node) => {
    if (node.style.zIndex === "999998" || node.style.zIndex === "999999") node.remove();
    else node.removeAttribute("contenteditable");
  });
  const width = Math.max(1, Math.ceil(doc.documentElement.clientWidth / zoom));
  const height = Math.max(1, Math.ceil(doc.documentElement.scrollHeight / zoom));
  const r = element.getBoundingClientRect();
  const x = Math.max(0, (r.left + win.scrollX) / zoom);
  const y = Math.max(0, (r.top + win.scrollY) / zoom);
  const w = Math.min(width - x, r.width / zoom);
  const h = Math.min(height - y, r.height / zoom);
  if (w < 2 || h < 2) return null;
  try {
    const buffer = await invoke<ArrayBuffer>("page_capture", {
      key: "annotate",
      html: `<!doctype html>\n${root.outerHTML}`,
      width,
      height,
      scale: 2,
      rect: [x, y, w, h],
      quality: null,
    });
    return await createImageBitmap(new Blob([buffer], { type: "image/png" }));
  } catch {
    return null;
  }
}

async function captureAnnotationPng(params: {
  rect: AnnotateRect;
  label: string;
  description: string;
  element: Element | null;
  /** The element photographed by the page engine (see photographElement); used instead of drawing it. */
  snapshot?: ImageBitmap | null;
  strokes: Stroke[];
}): Promise<File> {
  const { rect, label, description, element, snapshot, strokes } = params;
  const pad = 20;
  const maxW = 1200;
  const rawW = Math.max(160, Math.round(rect.width + pad * 2));
  const rawH = Math.max(100, Math.round(rect.height + pad * 2));
  const scale = rawW > maxW ? maxW / rawW : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(rawW * scale);
  canvas.height = Math.round(rawH * scale);
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.scale(scale, scale);
    ctx.fillStyle = "#fafafa";
    ctx.fillRect(0, 0, rawW, rawH);

    if (snapshot) {
      ctx.drawImage(snapshot, pad, pad, rect.width, rect.height);
    } else if (element) {
      const er = element.getBoundingClientRect();
      const drawn = await rasterizeElement(element, er.width || rect.width, er.height || rect.height);
      if (drawn) {
        try {
          ctx.drawImage(drawn, pad, pad, rect.width, rect.height);
        } catch {
          // Ignore tainted image draw and keep clean card background.
        }
      }
    } else {
      // Composite underlying canvas layers (Design Mode WebGL .page-layer + .design-canvas-layer) in DOM order.
      const canvases = Array.from(document.querySelectorAll("canvas")).filter(
        (c) => !c.classList.contains("annotate-canvas"),
      );
      for (const c of canvases) {
        const cr = c.getBoundingClientRect();
        if (cr.width <= 0 || cr.height <= 0 || c.width <= 0 || c.height <= 0) continue;
        const ix0 = Math.max(rect.x, cr.left);
        const iy0 = Math.max(rect.y, cr.top);
        const ix1 = Math.min(rect.x + rect.width, cr.right);
        const iy1 = Math.min(rect.y + rect.height, cr.bottom);
        if (ix1 <= ix0 || iy1 <= iy0) continue;
        const scaleX = c.width / cr.width;
        const scaleY = c.height / cr.height;
        const sx = (ix0 - cr.left) * scaleX;
        const sy = (iy0 - cr.top) * scaleY;
        const sw = (ix1 - ix0) * scaleX;
        const sh = (iy1 - iy0) * scaleY;
        const dx = pad + (ix0 - rect.x);
        const dy = pad + (iy0 - rect.y);
        const dw = ix1 - ix0;
        const dh = iy1 - iy0;
        try {
          ctx.drawImage(c, sx, sy, sw, sh, dx, dy, dw, dh);
        } catch {
          // Ignore tainted canvas.
        }
      }
    }

    // Highlight box
    ctx.strokeStyle = "#2563eb";
    ctx.lineWidth = 2;
    ctx.fillStyle = "rgba(37, 99, 235, 0.06)";
    ctx.fillRect(pad, pad, rect.width, rect.height);
    ctx.strokeRect(pad, pad, rect.width, rect.height);

    // Freehand strokes
    if (strokes.length > 0) {
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const stroke of strokes) {
        if (stroke.points.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x - rect.x + pad, stroke.points[0].y - rect.y + pad);
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i].x - rect.x + pad, stroke.points[i].y - rect.y + pad);
        }
        ctx.stroke();
      }
    }

    // Label pill
    ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
    const textW = ctx.measureText(label).width;
    const pillW = Math.min(rawW - pad * 2, textW + 14);
    ctx.fillStyle = "#2563eb";
    ctx.fillRect(pad, Math.max(2, pad - 20), pillW, 20);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(label, pad + 7, Math.max(15, pad - 6), pillW - 14);

    if (description.trim() !== "") {
      ctx.font = "500 11px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillStyle = "#333333";
      ctx.fillText(description.trim(), pad, rawH - 6, rawW - pad * 2);
    }
  }

  let blob: Blob | null = null;
  try {
    blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  } catch {
    // Fallback if canvas got tainted by external assets inside foreignObject.
    const fallback = document.createElement("canvas");
    fallback.width = 480;
    fallback.height = 180;
    const fctx = fallback.getContext("2d");
    if (fctx) {
      fctx.fillStyle = "#fafafa";
      fctx.fillRect(0, 0, 480, 180);
      fctx.strokeStyle = "#2563eb";
      fctx.lineWidth = 2;
      fctx.strokeRect(16, 16, 448, 148);
      fctx.fillStyle = "#2563eb";
      fctx.font = "600 13px -apple-system, sans-serif";
      fctx.fillText(label, 28, 44);
      fctx.fillStyle = "#525252";
      fctx.font = "400 12px -apple-system, sans-serif";
      fctx.fillText(`${Math.round(rect.width)} × ${Math.round(rect.height)} px`, 28, 68);
      if (description.trim() !== "") {
        fctx.fillStyle = "#171717";
        fctx.fillText(description.trim(), 28, 102, 424);
      }
    }
    blob = await new Promise<Blob | null>((resolve) => fallback.toBlob(resolve, "image/png"));
  }

  const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
  return new File([blob ?? new Blob()], `annotate-${stamp}.png`, { type: "image/png" });
}

export function AnnotateOverlay({ defaultMode = "element", initial = null, onClose, onAttach, onPanBy }: AnnotateOverlayProps) {
  const [mode, setMode] = useState<AnnotateMode>(defaultMode);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hovered, setHovered] = useState<ElementHit | null>(null);
  const [selected, setSelected] = useState<ElementHit | null>(null);
  const [regionStart, setRegionStart] = useState<{ x: number; y: number } | null>(null);
  const [regionRect, setRegionRect] = useState<AnnotateRect | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const [description, setDescription] = useState("");
  const [attaching, setAttaching] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [spacePan, setSpacePan] = useState(false);
  const [panning, setPanning] = useState(false);
  const panStart = useRef<{ x: number; y: number } | null>(null);
  const [overStage, setOverStage] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const drawCanvas = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /** Set when a selection opens the request box: the field takes the keyboard once it is rendered (it is not there before). */
  const focusWanted = useRef(false);
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    layerRef.current?.focus({ preventScroll: true });
  }, []);
  // Takes the keyboard into the request field as soon as it is rendered (see focusWanted).
  useEffect(() => {
    if (focusWanted.current && inputRef.current) {
      focusWanted.current = false;
      inputRef.current.focus();
    }
  });

  // The element the star picked is already the selection, with the request box open under it.
  useEffect(() => {
    if (!initial) return;
    setMode("element");
    setSelected({
      element: initial.element,
      rect: initial.rect,
      label: initial.label,
      frameTitle: initial.frameTitle,
      crossOrigin: false,
    });
    setAnchor({ x: initial.rect.x + initial.rect.width, y: initial.rect.y });
    focusWanted.current = true;
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const querySeq = useRef(0);
  const pendingQueries = useRef(new Map<number, HTMLIFrameElement>());
  const bridgeActive = useRef(false);

  const [crossOriginHint, setCrossOriginHint] = useState<{ x: number; y: number; label: string } | null>(null);

  const activeBox = useMemo<{ rect: AnnotateRect; label: string; element: Element | null } | null>(() => {
    if (mode === "element") {
      if (regionRect) {
        return {
          rect: regionRect,
          label: `region ${Math.round(regionRect.width)}×${Math.round(regionRect.height)}`,
          element: null,
        };
      }
      const target = selected ?? hovered;
      if (!target || !target.rect) return null;
      const prefix = target.frameTitle ? `${target.frameTitle} · ` : "";
      return { rect: target.rect, label: `${prefix}${target.label}`, element: target.element };
    }
    if (mode === "region") {
      if (!regionRect) return null;
      return {
        rect: regionRect,
        label: `region ${Math.round(regionRect.width)}×${Math.round(regionRect.height)}`,
        element: null,
      };
    }
    const bounds = strokesBounds(strokes);
    if (!bounds) return null;
    return {
      rect: bounds,
      label: `drawing ${Math.round(bounds.width)}×${Math.round(bounds.height)}`,
      element: null,
    };
  }, [mode, selected, hovered, regionRect, strokes]);

  const hasSelection =
    (mode === "element" && (selected !== null || (regionRect !== null && !regionStart))) ||
    (mode === "region" && regionRect !== null && !regionStart) ||
    (mode === "draw" && strokes.length > 0 && !drawing);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as
        | {
            type?: string;
            id?: number;
            select?: boolean;
            clientX?: number;
            clientY?: number;
            label?: string;
            rect?: AnnotateRect;
          }
        | undefined;
      if (!data || data.type !== "kanvas-annotate-hit" || typeof data.id !== "number" || !data.rect) {
        return;
      }
      const iframe = pendingQueries.current.get(data.id);
      pendingQueries.current.delete(data.id);
      if (!iframe) return;

      bridgeActive.current = true;
      const ir = iframe.getBoundingClientRect();
      const scaleX = ir.width / (iframe.offsetWidth || ir.width || 1);
      const scaleY = ir.height / (iframe.offsetHeight || ir.height || 1);
      const hit: ElementHit = {
        element: null,
        rect: {
          x: ir.left + data.rect.x * scaleX,
          y: ir.top + data.rect.y * scaleY,
          width: Math.max(8, data.rect.width * scaleX),
          height: Math.max(8, data.rect.height * scaleY),
        },
        label: data.label ?? "element",
        frameTitle: iframe.title || null,
        crossOrigin: false,
        crossOriginHit: true,
      };
      setCrossOriginHint(null);
      if (data.select) {
        setSelected(hit);
        setAnchor({ x: data.clientX ?? ir.left, y: data.clientY ?? ir.top });
        focusWanted.current = true;
      } else {
        setHovered(hit);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const queryCrossOriginIframe = useCallback(
    (hit: ElementHit, clientX: number, clientY: number, select: boolean) => {
      if (!hit.iframe || hit.innerX === undefined || hit.innerY === undefined) return;
      const id = ++querySeq.current;
      if (pendingQueries.current.size > 40) pendingQueries.current.clear();
      pendingQueries.current.set(id, hit.iframe);
      hit.iframe.contentWindow?.postMessage(
        {
          type: "kanvas-annotate-query",
          id,
          x: hit.innerX,
          y: hit.innerY,
          select,
          clientX,
          clientY,
        },
        "*",
      );
    },
    [],
  );

  const clearSelection = useCallback(() => {
    setSelected(null);
    setHovered(null);
    setRegionStart(null);
    setRegionRect(null);
    setStrokes([]);
    setAnchor(null);
    setDescription("");
    setPhoto(null);
    setCrossOriginHint(null);
  }, []);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (menuOpen) {
        setMenuOpen(false);
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [menuOpen, onClose]);

  useEffect(() => {
    const isTyping = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    const onDown = (e: globalThis.KeyboardEvent) => {
      if (e.code === "Space" && !isTyping(e.target)) {
        e.preventDefault();
        setSpacePan(true);
      }
    };
    const onUp = (e: globalThis.KeyboardEvent) => {
      if (e.code === "Space") setSpacePan(false);
    };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
    };
  }, []);

  useEffect(() => {
    const onMove = (e: globalThis.PointerEvent) => {
      const uiHit = e.target instanceof Element && e.target.closest(".annotate-bar, .annotate-menu");
      const inside = Boolean(uiHit) || isInsideArtboardPanel(e.clientX, e.clientY);
      setOverStage(inside);
      if (!inside) setHovered(null);
    };
    window.addEventListener("pointermove", onMove, true);
    return () => window.removeEventListener("pointermove", onMove, true);
  }, []);

  useEffect(() => {
    const canvas = drawCanvas.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const stroke of strokes) {
      if (stroke.points.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
      for (let i = 1; i < stroke.points.length; i++) {
        ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
      }
      ctx.stroke();
    }
  }, [strokes]);

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (panStart.current) {
      const dx = event.clientX - panStart.current.x;
      const dy = event.clientY - panStart.current.y;
      panStart.current = { x: event.clientX, y: event.clientY };
      onPanBy?.(dx, dy);
      return;
    }
    if (regionStart) {
      const x = Math.min(regionStart.x, event.clientX);
      const y = Math.min(regionStart.y, event.clientY);
      const width = Math.abs(event.clientX - regionStart.x);
      const height = Math.abs(event.clientY - regionStart.y);
      setRegionRect({ x, y, width, height });
      return;
    }
    if (mode === "element") {
      if (selected || regionRect) return;
      const hit = findElementAt(event.clientX, event.clientY);
      if (hit?.crossOrigin) {
        queryCrossOriginIframe(hit, event.clientX, event.clientY, false);
        if (!bridgeActive.current) {
          setHovered(null);
          setCrossOriginHint({ x: event.clientX, y: event.clientY, label: hit.label });
        }
      } else {
        setCrossOriginHint(null);
        setHovered(hit);
      }
      return;
    }
    if (mode === "draw" && drawing) {
      setStrokes((prev) => {
        if (prev.length === 0) return prev;
        const next = [...prev];
        const last = next[next.length - 1];
        next[next.length - 1] = {
          points: [...last.points, { x: event.clientX, y: event.clientY }],
        };
        return next;
      });
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button === 1 && onPanBy && isInsideArtboardPanel(event.clientX, event.clientY)) {
      event.preventDefault();
      panStart.current = { x: event.clientX, y: event.clientY };
      setPanning(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button !== 0) return;
    setMenuOpen(false);
    if (!isInsideArtboardPanel(event.clientX, event.clientY)) return;

    if (mode === "element") {
      const hit = findElementAt(event.clientX, event.clientY);
      if (hit && !hit.crossOrigin && hit.rect) {
        setRegionRect(null);
        setCrossOriginHint(null);
        setSelected(hit);
        setAnchor({ x: event.clientX, y: event.clientY });
        focusWanted.current = true;
      } else if (hit?.crossOrigin) {
        if (bridgeActive.current) {
          setRegionRect(null);
          setCrossOriginHint(null);
          queryCrossOriginIframe(hit, event.clientX, event.clientY, true);
        } else {
          setSelected(null);
          setCrossOriginHint(null);
          const start = { x: event.clientX, y: event.clientY };
          setRegionStart(start);
          setRegionRect({ x: start.x, y: start.y, width: 0, height: 0 });
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      }
      return;
    }
    if (mode === "region") {
      const start = { x: event.clientX, y: event.clientY };
      setRegionStart(start);
      setRegionRect({ x: start.x, y: start.y, width: 0, height: 0 });
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (mode === "draw") {
      setDrawing(true);
      setStrokes((prev) => [...prev, { points: [{ x: event.clientX, y: event.clientY }] }]);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (panStart.current) {
      panStart.current = null;
      setPanning(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      return;
    }
    if (regionStart) {
      setRegionStart(null);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (regionRect && (regionRect.width < 8 || regionRect.height < 8)) {
        setRegionRect(null);
      } else {
        setAnchor({ x: event.clientX, y: event.clientY });
        focusWanted.current = true;
      }
      return;
    }
    if (mode === "draw" && drawing) {
      setDrawing(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      setAnchor({ x: event.clientX, y: event.clientY });
      focusWanted.current = true;
    }
  };

  const submitAttach = async () => {
    if (attaching) return;
    const target = activeBox ?? {
      rect: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
      label: "viewport",
      element: null,
    };
    if (!hasSelection && description.trim() === "" && !photo) return;
    let resolvedLabel = target.label;
    if (!target.element) {
      const pageHits: string[] = [];
      for (const pageEl of Array.from(document.querySelectorAll<HTMLElement>(".canvas-world .design-page[data-key]"))) {
        const pr = pageEl.getBoundingClientRect();
        if (pr.width <= 0 || pr.height <= 0) continue;
        const overlaps =
          pr.left < target.rect.x + target.rect.width &&
          pr.right > target.rect.x &&
          pr.top < target.rect.y + target.rect.height &&
          pr.bottom > target.rect.y;
        if (overlaps && pageEl.dataset.key) {
          pageHits.push(pageEl.dataset.key.replace(/^page:/, ""));
        }
      }
      if (pageHits.length > 0) {
        resolvedLabel = `${pageHits.slice(0, 2).join(", ")} · ${target.label}`;
      }
    }
    setAttaching(true);
    try {
      const snapshot = target.element ? await photographElement(target.element) : null;
      const file = await captureAnnotationPng({
        rect: target.rect,
        label: resolvedLabel,
        description,
        element: target.element,
        snapshot,
        strokes,
      });
      snapshot?.close();
      await onAttach({
        file,
        label: resolvedLabel,
        description: description.trim(),
        photo: photo ?? undefined,
      });
      // The mode stays open: the next element can be picked straight away.
      clearSelection();
    } finally {
      setAttaching(false);
    }
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitAttach();
    }
  };

  const box = activeBox?.rect ?? null;
  const tagTop = box ? Math.max(8, box.y - 24) : 8;

  const barPos = useMemo(() => {
    if (!hasSelection || !anchor) return null;
    const barW = Math.min(420, window.innerWidth - 24);
    const barH = 46;
    const pad = 12;
    const refBox = box ?? { x: anchor.x, y: anchor.y, width: 0, height: 0 };
    const preferredLeft = anchor.x - barW / 2;
    const left = Math.max(pad, Math.min(window.innerWidth - barW - pad, preferredLeft));
    const below = refBox.y + refBox.height + 10;
    const above = refBox.y - barH - 10;
    const nearClick = anchor.y + 14;
    let top: number;
    if (below + barH <= window.innerHeight - pad) {
      top = below;
    } else if (above >= pad) {
      top = above;
    } else {
      top = Math.max(pad, Math.min(window.innerHeight - barH - pad, nearClick));
    }
    return { left, top, width: barW };
  }, [anchor, box, hasSelection]);

  return (
    <div
      ref={layerRef}
      tabIndex={-1}
      className="annotate-layer"
      data-annotate-ui="true"
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={(event: ReactWheelEvent<HTMLDivElement>) => {
        const el = layerRef.current;
        if (!el) return;
        const prev = el.style.pointerEvents;
        el.style.pointerEvents = "none";
        const under = document.elementFromPoint(event.clientX, event.clientY);
        el.style.pointerEvents = prev;
        if (under && under !== el) {
          under.dispatchEvent(
            new WheelEvent("wheel", {
              deltaX: event.deltaX,
              deltaY: event.deltaY,
              deltaZ: event.deltaZ,
              deltaMode: event.deltaMode,
              clientX: event.clientX,
              clientY: event.clientY,
              ctrlKey: event.ctrlKey,
              metaKey: event.metaKey,
              shiftKey: event.shiftKey,
              altKey: event.altKey,
              bubbles: true,
              cancelable: true,
            }),
          );
        }
      }}
      style={{
        cursor: panning ? "grabbing" : spacePan ? "grab" : overStage ? (mode === "element" ? "pointer" : "crosshair") : "auto",
        pointerEvents: spacePan || (!overStage && !regionStart && !drawing && !panning) ? "none" : "auto",
      }}
    >
      <canvas ref={drawCanvas} className="annotate-canvas" />

      {box && box.width > 0 && box.height > 0 && (
        <>
          <div
            className="annotate-box"
            style={{
              left: box.x,
              top: box.y,
              width: box.width,
              height: box.height,
            }}
          />
          <div
            className="annotate-tag"
            style={{
              left: Math.max(8, Math.min(window.innerWidth - 220, box.x)),
              top: tagTop,
            }}
          >
            {activeBox?.label}
          </div>
        </>
      )}

      {crossOriginHint && !box && (
        <div
          className="annotate-tag"
          style={{
            left: Math.max(8, Math.min(window.innerWidth - 260, crossOriginHint.x + 12)),
            top: Math.max(52, crossOriginHint.y + 14),
          }}
        >
          {crossOriginHint.label}
        </div>
      )}

      {barPos && (
        <div
          className="annotate-bar"
          data-annotate-ui="true"
          style={{ left: barPos.left, top: barPos.top, width: barPos.width }}
          onPointerDown={(event) => event.stopPropagation()}
        >
        <div className="annotate-mode-wrap">
          <button
            type="button"
            className="icon-btn small annotate-mode-btn"
            aria-label="Mode anotasi"
            title={`Mode: ${MODES.find((item) => item.id === mode)?.label ?? mode}`}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <Icon name="sliders" size={14} />
          </button>
          {menuOpen && (
            <div className="annotate-menu" role="menu">
              {MODES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={mode === item.id}
                  className={mode === item.id ? "active" : undefined}
                  onClick={() => {
                    setMode(item.id);
                    clearSelection();
                    setMenuOpen(false);
                  }}
                >
                  <span>{item.label}</span>
                  {mode === item.id && <Icon name="check" size={13} />}
                </button>
              ))}
              {hasSelection && (
                <button
                  type="button"
                  className="annotate-clear"
                  onClick={() => {
                    clearSelection();
                    setMenuOpen(false);
                  }}
                >
                  Reset pilihan
                </button>
              )}
            </div>
          )}
        </div>

        <input
          ref={inputRef}
          type="text"
          className="annotate-input"
          value={description}
          placeholder="Describe the change..."
          onChange={(event) => setDescription(event.target.value)}
          onKeyDown={onInputKeyDown}
        />

        {photo && (
          <span className="annotate-photo-chip" title={photo.name}>
            <span className="annotate-photo-name">{photo.name}</span>
            <button
              type="button"
              className="annotate-photo-clear"
              aria-label="Hapus foto"
              onClick={() => setPhoto(null)}
            >
              <Icon name="x" size={10} />
            </button>
          </span>
        )}
        <button
          type="button"
          className="icon-btn small annotate-photo-btn"
          aria-label="Pasang foto"
          title="Pasang foto"
          onClick={() => photoInputRef.current?.click()}
        >
          <Icon name="image" size={14} />
        </button>
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) setPhoto(file);
            event.target.value = "";
          }}
        />

        <button
          type="button"
          className="annotate-attach"
          disabled={attaching || (!hasSelection && description.trim() === "" && !photo)}
          onClick={() => void submitAttach()}
        >
          {attaching ? "Attaching..." : "Attach"}
        </button>
        </div>
      )}
    </div>
  );
}
