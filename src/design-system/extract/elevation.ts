import type { Elevation, Technique } from "../types";
import { bump, countUtilities, topKeys, type Source } from "./source";

const BLUR_PX: Record<string, number> = { sm: 4, "": 8, md: 12, lg: 16, xl: 24, "2xl": 40, "3xl": 64 };

function readBlur(source: Source): string | null {
  const named = topKeys(countUtilities(source, /^backdrop-blur(?:-(sm|md|lg|xl|2xl|3xl))?$/), 1)[0];
  if (named !== undefined) return `${BLUR_PX[named === "backdrop-blur" ? "" : named] ?? 8}px`;
  const css = /backdrop-filter:\s*blur\(([\d.]+px)\)/i.exec(source.html);
  return css ? css[1] : null;
}

function readShadows(source: Source): string[] {
  const counts = new Map<string, number>();
  for (const [token, count] of source.classCounts) {
    const u = token.slice(token.lastIndexOf(":") + 1);
    if (/^shadow(?:-(sm|md|lg|xl|2xl|inner))?$/.test(u) || /^shadow-\[.+\]$/.test(u)) bump(counts, u, count);
  }
  for (const decl of source.decls) {
    if (decl.prop === "box-shadow" && decl.value !== "none") bump(counts, decl.value);
  }
  return topKeys(counts, 3);
}

/** `white/10` -> `rgba(255, 255, 255, 0.1)`; other Tailwind names stay as written. */
function colorLabel(token: string): string {
  const m = /^(white|black)\/(\d+)$/.exec(token);
  if (!m) return token;
  const rgb = m[1] === "white" ? "255, 255, 255" : "0, 0, 0";
  return `rgba(${rgb}, ${parseInt(m[2], 10) / 100})`;
}

function readBorder(source: Source): string | null {
  const named = topKeys(countUtilities(source, /^border-((?:white|black)\/\d+|[a-z]+-\d{2,3}(?:\/\d+)?)$/), 1)[0];
  if (named !== undefined) return `1px ${colorLabel(named)}`;
  const css = source.decls.find((d) => d.prop === "border" && /solid/.test(d.value));
  return css ? css.value : null;
}

function techniquesFor(glass: boolean, shadows: string[], border: string | null, blur: string | null, shell: boolean): Technique[] {
  const out: Technique[] = [];
  if (shell) {
    out.push({
      title: "Gradient border shell",
      description:
        "Wrap the surface in an outer shell with 1px padding and a gradient background, then inset the real content with a slightly smaller radius so the gradient only appears as a hairline frame.",
    });
  }
  if (glass) {
    out.push({
      title: "Frosted glass surface",
      description: `Use a translucent fill with backdrop-filter: blur(${blur ?? "16px"}) and a hairline border so cards read as frosted material over the background.`,
    });
  }
  if (shadows.length > 0) {
    out.push({
      title: "Layered shadow",
      description: `Reuse one shadow recipe (${shadows[0]}) for every raised surface instead of mixing unrelated shadows.`,
    });
  }
  if (border) {
    out.push({
      title: "Border contrast",
      description: `Define edges with a single understated stroke (${border}) rather than heavy outlines.`,
    });
  }
  if (out.length === 0) {
    out.push({
      title: "Flat surfaces",
      description: "Separate regions with spacing and background shifts; avoid shadows and strokes unless a state needs them.",
    });
  }
  return out;
}

export function extractElevation(source: Source, isDark: boolean): Elevation {
  const blur = readBlur(source);
  const shadows = readShadows(source);
  const border = readBorder(source);
  const glass = blur !== null;
  const shell = /bg-gradient-to-/.test(source.html) && /\bp-px\b|\bp-\[1px\]/.test(source.html);
  const style: Elevation["style"] = glass ? "Glass" : shadows.length > 0 ? "Elevated" : border ? "Outlined" : "Flat";

  const ink = isDark ? "255, 255, 255" : "0, 0, 0";
  return {
    style,
    summary:
      "Depth is communicated through the page's surface treatment, border contrast and reusable shadow or blur recipes. Keep those recipes consistent across panels, cards and controls so the page reads as one material system.",
    techniques: techniquesFor(glass, shadows, border, blur, shell),
    border,
    blur,
    shadows,
    sample: {
      background: glass ? `rgba(${ink}, 0.06)` : "var(--surface)",
      border: border ? `1px solid rgba(${ink}, 0.14)` : "1px solid var(--border)",
      shadow: style === "Elevated" ? "0 8px 24px rgba(0, 0, 0, 0.18)" : "none",
      blur,
    },
  };
}
