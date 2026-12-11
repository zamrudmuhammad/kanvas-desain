/**
 * What a page says about itself in its <head>, so the app can group, order, size and connect pages without a second file
 * that could drift from the html:
 *
 *   <meta name="kanvas:section" content="Moon — mobile app">   which design (app, site, deck, banner set) it belongs to
 *   <meta name="kanvas:kind" content="app">                     app | web | slides | document | social | banner
 *   <meta name="kanvas:order" content="2">                      its place in the flow
 *   <meta name="kanvas:device" content="mobile">                mobile | tablet | laptop | desktop (apps and sites)
 *   <meta name="kanvas:role" content="home">                    the page the flow revolves around (home, dashboard, landing): it sits in the middle, the rest around it
 *   <meta name="kanvas:states" content="default, menu-open, loading, empty, error">   the states the page defines (values of body[data-state]), see states.ts
 *   <meta name="kanvas:size" content="a4">                      exact size (slides, documents, social, banners): a preset name (see presets.ts) or 1920x1080
 */

import { DESIGN_DEVICES, type DesignDevice } from "../preview/frames";
import { kindOfSize, resolveSize } from "./presets";

export type SectionKind = "app" | "web" | "slides" | "document" | "social" | "banner";

export const KINDS: SectionKind[] = ["app", "web", "slides", "document", "social", "banner"];

/** Kinds whose pages have an exact size of their own, and are walked in order rather than by links. */
export const FIXED_KINDS: SectionKind[] = ["slides", "document", "social", "banner"];

/** Kinds that can be shown full screen, one page after another. */
export const PRESENTABLE: SectionKind[] = ["slides", "document", "social"];

export interface PageMeta {
  section?: string;
  kind?: SectionKind;
  order?: number;
  /** The states the page defines, in the order the page lists them. */
  states?: string[];
  /** `home` marks the page everything else leads from. */
  role?: "home";
  device?: DesignDevice;
  size?: { width: number; height: number };
  /** The preset the size named, when it named one: it says what the page is for. */
  presetKind?: SectionKind;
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
  const size = resolveSize(metaContent(html, "size"));
  const device = metaContent(html, "device")?.toLowerCase();
  return {
    section: metaContent(html, "section"),
    kind: KINDS.find((item) => item === kind),
    states: metaContent(html, "states")
      ?.split(/[,\n]/)
      .map((item) => item.trim())
      .filter(Boolean),
    role: /^(home|hub|main)$/i.test(metaContent(html, "role") ?? "") ? "home" : undefined,
    order: Number.isFinite(order) && metaContent(html, "order") !== undefined ? order : undefined,
    device: DESIGN_DEVICES.find((item) => item.id === device),
    size: size ? { width: size.width, height: size.height } : undefined,
    presetKind: size?.preset?.kind,
  };
}

/** Sizes a kind starts from when a page does not give its own. */
export const KIND_DEFAULT_SIZE: Partial<Record<SectionKind, { width: number; height: number }>> = {
  slides: { width: 1920, height: 1080 },
  document: { width: 794, height: 1123 },
  social: { width: 1080, height: 1080 },
  banner: { width: 1200, height: 628 },
};

/** The kind of a page: what it says, else what its size and name suggest. */
export function inferKind(meta: PageMeta, file: string, width?: number): SectionKind {
  if (meta.kind) return meta.kind;
  if (meta.size) return meta.presetKind ?? kindOfSize(meta.size.width, meta.size.height);
  if (meta.device && (meta.device.id === "mobile" || meta.device.id === "tablet")) return "app";
  // No device said: a page the user already sized for a phone or a tablet is an app screen.
  if (!meta.device && width !== undefined && width <= 834) return "app";
  if (/slide|deck|presentation/i.test(file)) return "slides";
  return "web";
}

/** Fixed canvases (a slide, an ad) have the size they say; apps and sites take a device width and the height of their content. */
export function fixedSizeOf(meta: PageMeta, kind: SectionKind): { width: number; height: number } | undefined {
  if (!FIXED_KINDS.includes(kind)) return undefined;
  return meta.size ?? KIND_DEFAULT_SIZE[kind];
}
