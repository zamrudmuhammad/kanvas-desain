import type { DesignSystem, SectionId, TypeSpec } from "./types";

const spec = (s: TypeSpec) =>
  [s.family, [s.size, s.weight, s.lineHeight, s.letterSpacing].filter((v) => v !== null && v !== "").join(" / ")]
    .filter(Boolean)
    .join(" · ");

const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");

const writers: Record<SectionId, (ds: DesignSystem) => string> = {
  typography: ({ typography: t }) =>
    `## Typography\n\n- Heading system: ${spec(t.heading)}\n- Body system: ${spec(t.body)}\n- Fonts: ${t.fonts.join(", ")}`,

  colors: ({ palettes }) =>
    `## Colors\n\n${palettes
      .map((p) => `### ${p.role}\n\nBase ${p.base}\n\n${p.scale.map((s) => `- ${s.step}: ${s.hex}`).join("\n")}`)
      .join("\n\n")}`,

  overview: ({ overview }) => `## Overview\n\n${list(overview.map((o) => `${o.label}: ${o.value}`))}`,

  buttons: ({ buttons, buttonTotal }) =>
    `## Buttons\n\n${buttonTotal} styles detected.\n\n${buttons
      .map((b) => `### ${b.label} (${b.variant})\n\n\`\`\`html\n${b.html}\n\`\`\``)
      .join("\n\n")}`,

  icons: ({ icons }) =>
    `## Icons\n\n- Sets: ${icons.sets.join(", ") || "none detected"}${icons.treatment ? `\n- Treatment: ${icons.treatment}` : ""}`,

  spacing: ({ spacing: s }) =>
    `## Spacing\n\n- Base: ${s.base}px\n- Scale: ${s.scale.map((n) => `${n}px`).join(", ") || "n/a"}\n- Gaps: ${s.gaps.map((n) => `${n}px`).join(", ") || "n/a"}\n- Card padding: ${s.cardPadding ? `${s.cardPadding}px` : "n/a"}`,

  elevation: ({ elevation: e }) =>
    `## Elevation & Depth\n\n${e.style}. ${e.summary}\n\n${e.techniques.map((t) => `### ${t.title}\n\n${t.description}`).join("\n\n")}${
      e.border ? `\n\n- Border: ${e.border}` : ""
    }${e.blur ? `\n- Blur: ${e.blur}` : ""}`,

  shapes: ({ shapes: s }) =>
    `## Shapes\n\n- Radius family: ${s.radii.map((r) => `${r}px`).join(", ") || "n/a"}\n- Primary radius: ${s.primary !== null ? `${s.primary}px` : "n/a"}`,

  rules: ({ rules }) => `## Do's and Don'ts\n\n### Do\n\n${list(rules.dos)}\n\n### Don't\n\n${list(rules.donts)}`,

  motion: ({ motion: m }) =>
    `## Motion\n\n${m.summary}\n\n- Level: ${m.level}\n- Durations: ${m.durations.join(", ") || "n/a"}\n- Easings: ${m.easings.join(", ") || "n/a"}\n- Hover: ${m.hover.join(", ") || "n/a"}\n- Scroll: ${m.scroll.join(", ") || "n/a"}`,
};

export function sectionMarkdown(id: SectionId, ds: DesignSystem): string {
  return writers[id](ds);
}

export function toDesignMarkdown(ds: DesignSystem, ids: readonly SectionId[]): string {
  return `# DESIGN.md\n\n${ids.map((id) => sectionMarkdown(id, ds)).join("\n\n")}\n`;
}
