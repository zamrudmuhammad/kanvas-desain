import { useMemo, type ComponentType } from "react";
import { useLang } from "../../i18n";
import { extractDesignSystem } from "../extract";
import { toDesignMarkdown } from "../markdown";
import { SECTION_IDS, type SectionId } from "../types";
import type { PanelContext, SectionProps } from "./context";
import "./design-system.css";
import { ButtonsSection } from "./sections/ButtonsSection";
import { ColorsSection } from "./sections/ColorsSection";
import { ElevationSection } from "./sections/ElevationSection";
import { IconsSection } from "./sections/IconsSection";
import { MotionSection } from "./sections/MotionSection";
import { OverviewSection } from "./sections/OverviewSection";
import { RulesSection } from "./sections/RulesSection";
import { ShapesSection } from "./sections/ShapesSection";
import { SpacingSection } from "./sections/SpacingSection";
import { TypographySection } from "./sections/TypographySection";
import { useCopy } from "./useCopy";

/** One entry per section id; adding a section means a new id, a writer in markdown.ts and a line here. */
const SECTIONS: Record<SectionId, ComponentType<SectionProps>> = {
  typography: TypographySection,
  colors: ColorsSection,
  overview: OverviewSection,
  buttons: ButtonsSection,
  icons: IconsSection,
  spacing: SpacingSection,
  elevation: ElevationSection,
  shapes: ShapesSection,
  rules: RulesSection,
  motion: MotionSection,
};

interface StylesPanelProps {
  /** HTML of the page being inspected. */
  html: string | undefined;
  /** True when the page is an editable design (font pairings and color edits are enabled). */
  canEdit: boolean;
  onChangeHtml: (html: string) => void;
}

export function StylesPanel({ html, canEdit, onChangeHtml }: StylesPanelProps) {
  const { tr } = useLang();
  const { copied, copy } = useCopy();
  const ds = useMemo(() => extractDesignSystem(html), [html]);

  if (!ds || html === undefined) {
    return (
      <div className="ws-panel ds-panel">
        <p className="ds-empty">{tr("Select an HTML page to inspect its design system.", "Pilih halaman HTML untuk melihat design system-nya.")}</p>
      </div>
    );
  }

  const ctx: PanelContext = { canEdit, html, applyHtml: onChangeHtml, copied, copy };
  return (
    <div className="ws-panel ds-panel">
      <header className="ds-toolbar">
        <strong>DESIGN.md</strong>
        <button type="button" className="ds-copy primary" onClick={() => copy("all", toDesignMarkdown(ds, SECTION_IDS))}>
          {copied === "all" ? tr("Copied", "Disalin") : tr("Copy all", "Salin semua")}
        </button>
      </header>
      {SECTION_IDS.map((id) => {
        const Section = SECTIONS[id];
        return <Section key={id} ds={ds} ctx={ctx} />;
      })}
    </div>
  );
}
