export interface ExtractedStyles {
  fonts: string[];
  colors: string[];
  hasTailwind: boolean;
  hasIconify: boolean;
  isDark: boolean;
}

export interface FontPairing {
  id: string;
  heading: string;
  body: string;
  googleQuery: string;
}

export const FONT_PAIRINGS: FontPairing[] = [
  { id: "inter", heading: "Inter", body: "Inter", googleQuery: "Inter:wght@400;500;600;700" },
  {
    id: "jakarta",
    heading: "Plus Jakarta Sans",
    body: "Inter",
    googleQuery: "Plus+Jakarta+Sans:wght@500;600;700&family=Inter:wght@400;500",
  },
  {
    id: "space",
    heading: "Space Grotesk",
    body: "Inter",
    googleQuery: "Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500",
  },
  {
    id: "manrope",
    heading: "Manrope",
    body: "Inter",
    googleQuery: "Manrope:wght@500;600;700&family=Inter:wght@400;500",
  },
  {
    id: "dmsans",
    heading: "DM Sans",
    body: "DM Sans",
    googleQuery: "DM+Sans:wght@400;500;600;700",
  },
  {
    id: "playfair",
    heading: "Playfair Display",
    body: "Inter",
    googleQuery: "Playfair+Display:wght@500;600;700&family=Inter:wght@400;500",
  },
];

export function extractStylesFromHtml(html: string | undefined): ExtractedStyles {
  if (!html) {
    return { fonts: ["Inter"], colors: [], hasTailwind: false, hasIconify: false, isDark: false };
  }

  const fontMatches = new Set<string>();
  const gfRegex = /family=([A-Za-z0-9+]+)/g;
  let m: RegExpExecArray | null;
  while ((m = gfRegex.exec(html)) !== null) {
    fontMatches.add(m[1].replace(/\+/g, " "));
  }
  const ffRegex = /font-family:\s*['"]?([A-Za-z0-9\s-]+)['"]?/gi;
  while ((m = ffRegex.exec(html)) !== null) {
    const name = m[1].trim();
    if (!/^(sans-serif|serif|monospace|system-ui|-apple-system|inherit)$/i.test(name)) {
      fontMatches.add(name);
    }
  }
  if (fontMatches.size === 0) fontMatches.add("Inter");

  const colorCounts = new Map<string, number>();
  const hexRegex = /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
  while ((m = hexRegex.exec(html)) !== null) {
    let hex = m[0].toUpperCase();
    if (hex.length === 4) {
      hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
    }
    colorCounts.set(hex, (colorCounts.get(hex) ?? 0) + 1);
  }
  const colors = [...colorCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([hex]) => hex);

  const hasTailwind = /tailwindcss\.com|cdn\.tailwindcss/i.test(html);
  const hasIconify = /iconify-icon/i.test(html);
  const isDark =
    /bg-(?:zinc|slate|neutral|stone|gray)-(?:900|950)|bg-black|background(?:-color)?:\s*#0[0-9a-f]{5}|data-theme="dark"/i.test(
      html,
    );

  return {
    fonts: [...fontMatches].slice(0, 4),
    colors,
    hasTailwind,
    hasIconify,
    isDark,
  };
}

export function applyFontPairingToHtml(html: string, pairing: FontPairing): string {
  const linkTag = `<link id="kanvas-fonts" rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${pairing.googleQuery}&display=swap" />`;
  const styleTag = `<style id="kanvas-font-vars">body{font-family:'${pairing.body}',sans-serif;}h1,h2,h3,h4{font-family:'${pairing.heading}',sans-serif;}</style>`;

  let next = html
    .replace(/<link[^>]*id="kanvas-fonts"[^>]*>\s*/gi, "")
    .replace(/<style[^>]*id="kanvas-font-vars"[^>]*>[\s\S]*?<\/style>\s*/gi, "");

  if (/<\/head>/i.test(next)) {
    next = next.replace(/<\/head>/i, `  ${linkTag}\n  ${styleTag}\n</head>`);
  } else {
    next = `${linkTag}\n${styleTag}\n${next}`;
  }
  return next;
}

export function replaceHexColorInHtml(html: string, oldHex: string, newHex: string): string {
  const escaped = oldHex.replace("#", "\\#");
  return html.replace(new RegExp(escaped, "gi"), newHex);
}
