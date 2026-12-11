/**
 * What a page says about itself in its <head>, so the app can group, order, size and connect pages without a second file
 * that could drift from the html:
 *
 *   <meta name="kanvas:section" content="Moon — mobile app">   which design (app, site, deck, banner set) it belongs to
 *   <meta name="kanvas:kind" content="app">                     app | web | slides | banner
 *   <meta name="kanvas:order" content="2">                      its place in the flow
 *   <meta name="kanvas:device" content="mobile">                mobile | tablet | laptop | desktop (apps and sites)
 *   <meta name="kanvas:size" content="1920x1080">               exact size (slides and banners)
 */

import { DESIGN_DEVICES, type DesignDevice } from "../preview/frames";

export type SectionKind = "app" | "web" | "slides" | "banner";

export const KINDS: SectionKind[] = ["app", "web", "slides", "banner"];

export interface PageMeta {
  section?: string;
  kind?: SectionKind;
  order?: number;
  device?: DesignDevice;
  size?: { width: number; height: number };
}

/** The content of `<meta name="kanvas:NAME" content="...">`, whichever order its attributes come in. */
function metaContent(html: string, name: string): string | undefined {
  const head = html.slice(0, 6000);
  const tag = new RegExp(`<meta\\s+[^>]*name=["']kanvas:${name}["'][^>]*>`, "i").exec(head)?.[0];
  const value = tag && /content=["']([^"']*)["']/i.exec(tag)?.[1]?.trim();
  return value || undefined;
}

export function parsePageMeta(html: string | undefined): PageMeta {
  if (!html) return {};
  const kind = metaContent(html, "kind")?.toLowerCase();
  const order = Number(metaContent(html, "order"));
  const size = /^(\d{2,5})\s*[x×]\s*(\d{2,5})$/i.exec(metaContent(html, "size") ?? "");
  const device = metaContent(html, "device")?.toLowerCase();
  return {
    section: metaContent(html, "section"),
    kind: KINDS.find((item) => item === kind),
    order: Number.isFinite(order) && metaContent(html, "order") !== undefined ? order : undefined,
    device: DESIGN_DEVICES.find((item) => item.id === device),
    size: size ? { width: Number(size[1]), height: Number(size[2]) } : undefined,
  };
}

/** Sizes a kind starts from when a page does not give its own. */
export const KIND_DEFAULT_SIZE: Partial<Record<SectionKind, { width: number; height: number }>> = {
  slides: { width: 1920, height: 1080 },
  banner: { width: 1080, height: 1080 },
};

/** The kind of a page: what it says, else what its size and name suggest. */
export function inferKind(meta: PageMeta, file: string, width?: number): SectionKind {
  if (meta.kind) return meta.kind;
  if (meta.size) {
    const { width, height } = meta.size;
    return width >= 1200 && Math.abs(width / height - 16 / 9) < 0.08 ? "slides" : "banner";
  }
  if (meta.device && (meta.device.id === "mobile" || meta.device.id === "tablet")) return "app";
  // No device said: a page the user already sized for a phone or a tablet is an app screen.
  if (!meta.device && width !== undefined && width <= 834) return "app";
  if (/slide|deck|presentation/i.test(file)) return "slides";
  return "web";
}

/** Fixed canvases (a slide, an ad) have the size they say; apps and sites take a device width and the height of their content. */
export function fixedSizeOf(meta: PageMeta, kind: SectionKind): { width: number; height: number } | undefined {
  if (kind !== "slides" && kind !== "banner") return undefined;
  return meta.size ?? KIND_DEFAULT_SIZE[kind];
}
