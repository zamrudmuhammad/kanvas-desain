import type { DesignSystem } from "../types";
import { extractButtons } from "./buttons";
import { extractElevation } from "./elevation";
import { extractIcons } from "./icons";
import { extractMotion } from "./motion";
import { extractOverview, hasTailwind, isDarkPage } from "./overview";
import { extractPalettes, rankedColors } from "./palette";
import { deriveRules } from "./rules";
import { extractShapes } from "./shapes";
import { readPageHead, readSource } from "./source";
import { extractSpacing } from "./spacing";
import { extractTypography } from "./typography";

/** Reads one HTML page and returns its design system. Pure: no DOM mutation, no network. */
export function extractDesignSystem(html: string | undefined): DesignSystem | null {
  if (!html) return null;
  const source = readSource(html);
  const isDark = isDarkPage(source);
  const palettes = extractPalettes(source);
  const spacing = extractSpacing(source);
  const shapes = extractShapes(source);
  const elevation = extractElevation(source, isDark);
  const motion = extractMotion(source);
  const { samples, total } = extractButtons(source);

  return {
    typography: extractTypography(source),
    palettes,
    colors: rankedColors(source).slice(0, 12),
    overview: extractOverview(source),
    buttons: samples,
    buttonTotal: total,
    icons: extractIcons(source),
    spacing,
    shapes,
    elevation,
    rules: deriveRules({ palettes, spacing, shapes, elevation, motion }),
    motion,
    isDark,
    hasTailwind: hasTailwind(source),
    head: readPageHead(source),
  };
}
