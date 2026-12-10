import type { Elevation, Motion, Palette, Rules, Shapes, Spacing } from "../types";

interface Inputs {
  palettes: Palette[];
  spacing: Spacing;
  shapes: Shapes;
  elevation: Elevation;
  motion: Motion;
}

/** Derives the Do's and Don'ts from what was detected so they never contradict the page. */
export function deriveRules({ palettes, spacing, shapes, elevation, motion }: Inputs): Rules {
  const dos: string[] = [];
  const donts: string[] = [];

  if (palettes.some((p) => p.role === "primary")) {
    dos.push("Use the primary palette as the main accent for emphasis and action states.");
  }
  dos.push(`Keep spacing aligned to the detected ${spacing.base}px rhythm.`);
  dos.push(`Reuse the ${elevation.style} surface treatment consistently across cards and controls.`);
  if (shapes.radii.length > 0) {
    dos.push(`Keep corner radii within the detected ${shapes.radii.map((r) => `${r}px`).join(", ")} family.`);
  }

  donts.push("Do not introduce extra accent colors outside the core palette roles unless the page needs a new semantic state.");
  donts.push("Do not mix unrelated shadow or blur recipes that break the current depth system.");
  donts.push(
    motion.level === "Minimal"
      ? "Do not add decorative motion; keep transitions short and functional."
      : `Do not exceed the detected ${motion.level.toLowerCase()} motion intensity without a deliberate reason.`,
  );
  return { dos, donts };
}
