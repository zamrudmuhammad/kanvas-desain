import type { OverviewItem } from "../types";
import { countUtilities, type Source } from "./source";

function sum(counts: Map<string, number>): number {
  let total = 0;
  for (const n of counts.values()) total += n;
  return total;
}

export function hasTailwind(source: Source): boolean {
  return /tailwindcss\.com|cdn\.tailwindcss|tailwind\.config/i.test(source.html);
}

export function isDarkPage(source: Source): boolean {
  return /bg-(?:zinc|slate|neutral|stone|gray)-(?:900|950)|bg-black|bg-\[#0[0-9a-f]{5}\]|background(?:-color)?:\s*#0[0-9a-f]{5}|data-theme="dark"|class="[^"]*\bdark\b/i.test(
    source.html,
  );
}

function contentWidth(source: Source): string {
  const widths = countUtilities(source, /^max-w-(screen-\w+|\w+|\[\d+px\])$/);
  const named: Record<string, string> = {
    "7xl": "1280px", "6xl": "1152px", "5xl": "1024px", "4xl": "896px", "screen-xl": "1280px", "screen-2xl": "1536px",
  };
  for (const key of ["7xl", "6xl", "5xl", "screen-xl", "screen-2xl", "4xl"]) {
    if (widths.has(key)) return `Contained · ${named[key]}`;
  }
  return sum(widths) > 0 ? "Contained" : "Full Bleed";
}

function framing(source: Source): string {
  const blur = sum(countUtilities(source, /^backdrop-blur/)) + (/backdrop-filter/i.test(source.html) ? 1 : 0);
  if (blur > 0) return "Glassy";
  if (sum(countUtilities(source, /^shadow(-|$)/)) > 0 || /box-shadow/i.test(source.html)) return "Elevated";
  if (sum(countUtilities(source, /^border(-|$)/)) > 0) return "Outlined";
  return "Flat";
}

function gridStrength(source: Source): string {
  const grids = sum(countUtilities(source, /^(grid|grid-cols-\d+)$/)) + (/display:\s*grid/i.test(source.html) ? 1 : 0);
  if (grids >= 4) return "Strong";
  if (grids >= 1) return "Subtle";
  return "None";
}

function layoutKind(source: Source): string {
  const grid = sum(countUtilities(source, /^grid$/)) + (/display:\s*grid/i.test(source.html) ? 1 : 0);
  const flex = sum(countUtilities(source, /^flex$/)) + (/display:\s*flex/i.test(source.html) ? 1 : 0);
  return grid >= flex ? "Grid" : "Flex";
}

export function extractOverview(source: Source): OverviewItem[] {
  return [
    { label: "Layout", value: layoutKind(source) },
    { label: "Content width", value: contentWidth(source) },
    { label: "Framing", value: framing(source) },
    { label: "Grid", value: gridStrength(source) },
    { label: "Theme", value: isDarkPage(source) ? "Dark" : "Light" },
    { label: "CSS", value: hasTailwind(source) ? "Tailwind CDN" : "Custom CSS" },
  ];
}
