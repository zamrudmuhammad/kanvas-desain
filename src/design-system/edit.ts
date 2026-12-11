/** Mutations that write design-system choices back into a page's HTML. */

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
  {
    id: "figtree",
    heading: "Figtree",
    body: "Figtree",
    googleQuery: "Figtree:wght@400;500;600;700",
  },
  {
    id: "geist",
    heading: "Geist",
    body: "Geist",
    googleQuery: "Geist:wght@400;500;600;700",
  },
];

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
