/**
 * Design tokens and the standard component CSS, derived from an extracted design system.
 *
 * This is what gets "locked" into the project: `DESIGN.md` (spec the agents must follow) and
 * `design-tokens.css` (the same CSS, ready to link). Pure data in, strings out.
 */
import { hslOf, readableOn } from "./color";
import { rem, typeClassesCss, typeStyles, typeTokenEntries } from "./typeScale";
import type { DesignSystem, Palette } from "./types";

export interface Token {
  name: string;
  value: string;
  usage: string;
}

export interface TokenGroup {
  id: "color" | "font" | "type" | "radius" | "space" | "shadow" | "motion";
  title: string;
  tokens: Token[];
}

export interface ButtonSpec {
  className: string;
  label: string;
  usage: string;
  html: string;
}

const find = (palettes: Palette[], role: Palette["role"]) => palettes.find((p) => p.role === role);

function stepOf(palette: Palette | undefined, step: number): string | null {
  return palette?.scale.find((s) => s.step === step)?.hex ?? null;
}

const px = (n: number) => rem(n);

function colorTokens(ds: DesignSystem): Token[] {
  const out: Token[] = [];
  const roles: Record<Palette["role"], string> = {
    primary: "Brand: the most used colored hue on the page",
    secondary: "Darkest neutral: default text and dark UI",
    tertiary: "Accent: the second colored hue",
    neutral: "Light neutral: surfaces and backgrounds",
  };
  for (const p of ds.palettes) {
    out.push({ name: `--color-${p.role}`, value: p.base, usage: roles[p.role] });
    for (const s of p.scale) out.push({ name: `--color-${p.role}-${s.step}`, value: s.hex, usage: `${p.role} scale ${s.step}` });
  }
  const primary = find(ds.palettes, "primary");
  const neutral = find(ds.palettes, "neutral");
  const secondary = find(ds.palettes, "secondary");
  // The page's darkest neutral is its text color; only trust it when it really is dark.
  const darkText = secondary && hslOf(secondary.base).l < 0.3 ? secondary : undefined;
  out.push({
    name: "--color-on-primary",
    value: readableOn(primary?.base ?? darkText?.base ?? "#000000"),
    usage: "Text and icons on brand fills",
  });
  out.push({
    name: "--color-background",
    value: ds.isDark ? (stepOf(neutral, 950) ?? "#0a0a0a") : "#ffffff",
    usage: "Page background",
  });
  out.push({
    name: "--color-foreground",
    value: ds.isDark ? "#fafafa" : (darkText?.base ?? stepOf(neutral, 900) ?? "#171717"),
    usage: "Default text",
  });
  out.push({
    name: "--color-border",
    value: ds.isDark ? (stepOf(neutral, 800) ?? "#262626") : (stepOf(darkText, 100) ?? stepOf(neutral, 200) ?? "#e5e5e5"),
    usage: "Borders and dividers",
  });
  return out;
}

function fontTokens(ds: DesignSystem): Token[] {
  const { heading, body } = ds.typography;
  const stack = (family: string) => `'${family}', system-ui, sans-serif`;
  return [
    { name: "--font-heading", value: stack(heading.family), usage: "Headings" },
    { name: "--font-body", value: stack(body.family), usage: "Body text, buttons and UI" },
  ];
}

function typeTokens(ds: DesignSystem): Token[] {
  return typeStyles(ds).flatMap(typeTokenEntries);
}

function radiusTokens(ds: DesignSystem): Token[] {
  const names = ["sm", "md", "lg", "xl", "2xl"];
  const radii = [...new Set(ds.shapes.radii)].sort((a, b) => a - b).slice(0, names.length);
  const out: Token[] = radii.map((r, i) => ({ name: `--radius-${names[i]}`, value: px(r), usage: "Corner radius" }));
  out.push({ name: "--radius-primary", value: px(ds.shapes.primary ?? radii[1] ?? radii[0] ?? 8), usage: "Buttons and cards" });
  out.push({ name: "--radius-full", value: "9999px", usage: "Pills and avatars" });
  return out;
}

function spaceTokens(ds: DesignSystem): Token[] {
  const out: Token[] = [{ name: "--space-base", value: px(ds.spacing.base), usage: "Base unit (rem)" }];
  for (const n of [...new Set(ds.spacing.scale)].sort((a, b) => a - b)) {
    out.push({ name: `--space-${n}`, value: px(n), usage: "Spacing scale" });
  }
  return out;
}

function shadowTokens(ds: DesignSystem): Token[] {
  return ds.elevation.shadows.slice(0, 4).map((value, i) => ({ name: `--shadow-${i + 1}`, value, usage: "Elevation" }));
}

function motionTokens(ds: DesignSystem): Token[] {
  const out: Token[] = [];
  ds.motion.durations.slice(0, 3).forEach((value, i) => out.push({ name: `--duration-${i + 1}`, value, usage: "Transition duration" }));
  ds.motion.easings.slice(0, 2).forEach((value, i) => out.push({ name: `--ease-${i + 1}`, value, usage: "Easing" }));
  return out;
}

export function buildTokens(ds: DesignSystem): TokenGroup[] {
  const groups: TokenGroup[] = [
    { id: "color", title: "Colors", tokens: colorTokens(ds) },
    { id: "font", title: "Fonts", tokens: fontTokens(ds) },
    { id: "type", title: "Type", tokens: typeTokens(ds) },
    { id: "radius", title: "Radius", tokens: radiusTokens(ds) },
    { id: "space", title: "Spacing", tokens: spaceTokens(ds) },
    { id: "shadow", title: "Shadows", tokens: shadowTokens(ds) },
    { id: "motion", title: "Motion", tokens: motionTokens(ds) },
  ];
  return groups.filter((g) => g.tokens.length > 0);
}

function hasToken(groups: TokenGroup[], name: string): boolean {
  return groups.some((g) => g.tokens.some((t) => t.name === name));
}

export const BUTTON_SPECS: ButtonSpec[] = [
  { className: "btn btn-primary", label: "Primary", usage: "One main action per view", html: '<button class="btn btn-primary">Primary</button>' },
  { className: "btn btn-secondary", label: "Secondary", usage: "Supporting action", html: '<button class="btn btn-secondary">Secondary</button>' },
  { className: "btn btn-ghost", label: "Ghost", usage: "Low emphasis, inline actions", html: '<button class="btn btn-ghost">Ghost</button>' },
];

/** The standard button classes, written only with tokens. */
export function buttonCss(groups: TokenGroup[]): string {
  const duration = hasToken(groups, "--duration-1") ? "var(--duration-1)" : "180ms";
  const primaryHover = hasToken(groups, "--color-primary-600") ? "var(--color-primary-600)" : "var(--color-primary)";
  return `.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 0.75rem 1.25rem;
  border: 1px solid transparent;
  border-radius: var(--radius-primary);
  font: 600 0.875rem/1 var(--font-body);
  cursor: pointer;
  transition: background-color ${duration} ease, border-color ${duration} ease, transform ${duration} ease;
}
.btn:active { transform: scale(0.97); }
.btn:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 0.125rem; }
.btn-primary { background: var(--color-primary); color: var(--color-on-primary); }
.btn-primary:hover { background: ${primaryHover}; }
.btn-secondary { background: transparent; color: var(--color-foreground); border-color: var(--color-border); }
.btn-secondary:hover { background: color-mix(in srgb, var(--color-foreground) 6%, transparent); }
.btn-ghost { background: transparent; color: var(--color-foreground); }
.btn-ghost:hover { background: color-mix(in srgb, var(--color-foreground) 6%, transparent); }`;
}

/** `:root` custom properties plus the standard component CSS. */
export function tokensCss(groups: TokenGroup[]): string {
  const lines = groups.flatMap((g) => [`  /* ${g.title} */`, ...g.tokens.map((t) => `  ${t.name}: ${t.value};`)]);
  return `:root {\n${lines.join("\n")}\n}\n\n${typeClassesCss()}\n\n${buttonCss(groups)}`;
}

/** Complete HTML head chunk used to preview components exactly as the agents must write them. */
export function previewHead(ds: DesignSystem, groups: TokenGroup[]): string {
  const family = ds.typography.body.family;
  const fonts = [...new Set([ds.typography.heading.family, family])]
    .map((f) => `family=${encodeURIComponent(f).replace(/%20/g, "+")}:wght@400;500;600;700`)
    .join("&");
  return `<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?${fonts}&display=swap" rel="stylesheet"><style>${tokensCss(groups)}\nbody{background:var(--color-background);color:var(--color-foreground);font-family:var(--font-body);}</style>`;
}
