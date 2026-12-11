/** Data model for a design system extracted from an HTML page. Pure data, no UI. */

export type ColorRole = "primary" | "secondary" | "tertiary" | "neutral";

export interface ScaleStep {
  step: number;
  hex: string;
}

export interface Palette {
  role: ColorRole;
  base: string;
  scale: ScaleStep[];
}

export interface TypeSpec {
  family: string;
  size: string | null;
  weight: number | null;
  lineHeight: string | null;
  letterSpacing: string | null;
}

export interface Typography {
  heading: TypeSpec;
  body: TypeSpec;
  fonts: string[];
}

export interface OverviewItem {
  label: string;
  value: string;
}

export type ButtonVariant = "filled" | "outline" | "ghost";

export interface ButtonSample {
  label: string;
  variant: ButtonVariant;
  html: string;
}

export type IconSample =
  | { kind: "iconify"; name: string }
  | { kind: "lucide"; name: string }
  | { kind: "svg"; html: string };

export interface IconInfo {
  sets: string[];
  treatment: string | null;
  samples: IconSample[];
}

export interface Spacing {
  base: number;
  scale: number[];
  gaps: number[];
  cardPadding: number | null;
}

export interface Shapes {
  radii: number[];
  primary: number | null;
}

export interface Technique {
  title: string;
  description: string;
}

export interface SurfaceSample {
  background: string;
  border: string;
  shadow: string;
  blur: string | null;
}

export interface Elevation {
  style: "Glass" | "Elevated" | "Outlined" | "Flat";
  summary: string;
  techniques: Technique[];
  border: string | null;
  blur: string | null;
  shadows: string[];
  sample: SurfaceSample;
}

export interface Rules {
  dos: string[];
  donts: string[];
}

export type MotionLevel = "Minimal" | "Moderate" | "Expressive";

export interface Motion {
  level: MotionLevel;
  summary: string;
  durations: string[];
  easings: string[];
  hover: string[];
  scroll: string[];
}

/** Pieces of the source page's <head> needed to render faithful previews. */
export interface PageHead {
  html: string;
  htmlClass: string;
  bodyClass: string;
  bodyStyle: string;
}

export interface DesignSystem {
  typography: Typography;
  palettes: Palette[];
  /** Most-used opaque colors on the page, most frequent first. */
  colors: string[];
  overview: OverviewItem[];
  buttons: ButtonSample[];
  buttonTotal: number;
  icons: IconInfo;
  spacing: Spacing;
  shapes: Shapes;
  elevation: Elevation;
  rules: Rules;
  motion: Motion;
  isDark: boolean;
  hasTailwind: boolean;
  head: PageHead;
}

export const SECTION_IDS = [
  "typography",
  "colors",
  "tokens",
  "overview",
  "buttons",
  "icons",
  "spacing",
  "elevation",
  "shapes",
  "rules",
  "motion",
] as const;

export type SectionId = (typeof SECTION_IDS)[number];
