import { BUTTON_SPECS, buildTokens, tokensCss } from "./tokens";
import { rem, typeStyles, weightName } from "./typeScale";
import type { DesignSystem, SectionId } from "./types";

const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");

const writers: Record<SectionId, (ds: DesignSystem) => string> = {
  typography: (ds) => {
    const t = ds.typography;
    const rows = typeStyles(ds)
      .map(
        (s) =>
          `| ${s.label} | \`.text-${s.id}\` | ${weightName(s.weight)} | ${rem(s.size)} (${s.size}px) | ${rem(s.line)} (${s.line}px) | ${rem(s.tracking)} |`,
      )
      .join("\n");
    return `## Typography\n\n- Heading font: ${t.heading.family} (\`--font-heading\`)\n- Body font: ${t.body.family} (\`--font-body\`)\n- Fonts: ${t.fonts.join(", ")}\n- Unit: rem (1rem = 16px)\n\nEvery text uses exactly one style below via its class. Never set font-size, line-height, letter-spacing or font-weight by hand.\n\n| Style | Class | Weight | Size | Line height | Letter spacing |\n| --- | --- | --- | --- | --- | --- |\n${rows}`;
  },

  colors: ({ palettes }) =>
    `## Colors\n\n${palettes
      .map((p) => `### ${p.role}\n\nBase ${p.base}\n\n${p.scale.map((s) => `- ${s.step}: ${s.hex}`).join("\n")}`)
      .join("\n\n")}`,

  tokens: (ds) =>
    `## Tokens\n\n${buildTokens(ds)
      .filter((g) => g.id !== "type")
      .map((g) => `### ${g.title}\n\n${g.tokens.map((t) => `- \`${t.name}\`: ${t.value}`).join("\n")}`)
      .join("\n\n")}\n\n### CSS\n\n\`\`\`css\n${tokensCss(buildTokens(ds))}\n\`\`\``,

  overview: ({ overview }) => `## Overview\n\n${list(overview.map((o) => `${o.label}: ${o.value}`))}`,

  buttons: ({ buttons, buttonTotal }) =>
    `## Buttons\n\nStandard (use these): ${BUTTON_SPECS.map((b) => `\`${b.className}\``).join(", ")}\n\n${buttonTotal} styles detected on the page.\n\n${buttons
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

/** Sections that stay as written prose in the spec; colors and buttons are covered by tokens and components. */
const SPEC_SECTIONS: readonly SectionId[] = ["overview", "typography", "icons", "spacing", "elevation", "shapes", "motion", "rules"];

/**
 * The project's locked design system: the one file every agent must follow when it writes UI.
 * Rules first, then machine-usable tokens and CSS, then the standard components, then prose.
 */
export function toSpecMarkdown(ds: DesignSystem): string {
  const groups = buildTokens(ds);
  const iconSets = ds.icons.sets.join(", ");
  const rules = [
    "Use only the tokens below. No hex colors, font families, radii, spacing or shadows outside them.",
    "Copy the **Token CSS** block verbatim into a `<style>` tag in every page (inline, not `<link>`: previews render from source and cannot load relative files). Write all styles with `var(--token)`.",
    "Units are rem (1rem = 16px). Use px only for 1px borders and hairlines.",
    "All text uses a style from the **Typography** table through its `.text-*` class. Never set font-size, line-height, letter-spacing or font-weight directly.",
    "Buttons are only `.btn` with `.btn-primary`, `.btn-secondary` or `.btn-ghost`. Do not restyle them per page.",
    iconSets ? `Icons come from ${iconSets} only.` : "Use a single icon set across the whole project.",
    "If the design needs something the tokens do not cover, say so and ask the user to update DESIGN.md. Never invent new tokens silently.",
  ];
  const tables = groups
    .filter((g) => g.id !== "type")
    .map((g) => `### ${g.title}\n\n| Token | Value | Usage |\n| --- | --- | --- |\n${g.tokens.map((t) => `| \`${t.name}\` | \`${t.value}\` | ${t.usage} |`).join("\n")}`)
    .join("\n\n");
  const components = `## Components\n\n### Buttons\n\n${BUTTON_SPECS.map(
    (b) => `- **${b.label}** (${b.usage})\n\n  \`\`\`html\n  ${b.html}\n  \`\`\``,
  ).join("\n")}`;
  const prose = SPEC_SECTIONS.map((id) => sectionMarkdown(id, ds)).join("\n\n");
  return `# DESIGN.md\n\n> Locked design system for this project. Every agent that writes or edits UI MUST read and follow this file.\n\n## Rules (mandatory)\n\n${rules
    .map((r, i) => `${i + 1}. ${r}`)
    .join("\n")}\n\n## Tokens\n\n${tables}\n\n## Token CSS (copy verbatim)\n\n\`\`\`css\n${tokensCss(groups)}\n\`\`\`\n\n${components}\n\n${prose}\n`;
}
