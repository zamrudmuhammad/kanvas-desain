import { useCallback, useEffect, useMemo, useState, type ComponentType } from "react";
import { readProjectDesign, writeProjectDesign } from "../../agent";
import { useLang } from "../../i18n";
import { Icon } from "../../icons";
import { extractDesignSystem } from "../extract";
import { toSpecMarkdown } from "../markdown";
import { buildTokens, previewHead, tokensCss } from "../tokens";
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
import { TokensSection } from "./sections/TokensSection";
import { ShapesSection } from "./sections/ShapesSection";
import { SpacingSection } from "./sections/SpacingSection";
import { TypographySection } from "./sections/TypographySection";
import { useCopy } from "./useCopy";

/** One entry per section id; adding a section means a new id, a writer in markdown.ts and a line here. */
const SECTIONS: Record<SectionId, ComponentType<SectionProps>> = {
  typography: TypographySection,
  colors: ColorsSection,
  tokens: TokensSection,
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
  /** Project folder the design system is locked into. Locking is unavailable without it. */
  projectDir?: string;
  onBack?: () => void;
}

export function StylesPanel({ html, canEdit, onChangeHtml, projectDir, onBack }: StylesPanelProps) {
  const { tr } = useLang();
  const { copied, copy } = useCopy();
  const ds = useMemo(() => extractDesignSystem(html), [html]);
  const groups = useMemo(() => (ds ? buildTokens(ds) : []), [ds]);
  const spec = useMemo(() => (ds ? toSpecMarkdown(ds) : ""), [ds]);
  const standardHead = useMemo(
    () => ({ html: ds ? previewHead(ds, groups) : "", htmlClass: "", bodyClass: "", bodyStyle: "" }),
    [ds, groups],
  );

  // The locked copy on disk, so the panel can tell whether the page still matches it.
  const [locked, setLocked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setLocked(null);
    if (projectDir) {
      void readProjectDesign(projectDir)
        .then((text) => !cancelled && setLocked(text))
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [projectDir]);

  const lock = useCallback(async () => {
    if (!projectDir || !ds) return;
    setSaving(true);
    try {
      await writeProjectDesign(projectDir, spec, tokensCss(groups));
      setLocked(spec);
    } finally {
      setSaving(false);
    }
  }, [projectDir, ds, spec, groups]);

  if (!ds || html === undefined) {
    return (
      <div className="ws-panel ds-panel">
        {onBack && (
          <header className="ds-toolbar">
            <button type="button" className="ds-back" onClick={onBack}>
              <Icon name="chevronLeft" size={14} />
              <span>{tr("Back", "Kembali")}</span>
            </button>
          </header>
        )}
        <p className="ds-empty">{tr("Select an HTML page to inspect its design system.", "Pilih halaman HTML untuk melihat design system-nya.")}</p>
      </div>
    );
  }

  const ctx: PanelContext = { canEdit, html, applyHtml: onChangeHtml, copied, copy, standardHead };
  const state = locked === null ? "none" : locked === spec ? "locked" : "stale";
  return (
    <div className="ws-panel ds-panel">
      <header className="ds-toolbar">
        <div className="ds-toolbar-left">
          {onBack && (
            <button type="button" className="ds-back" onClick={onBack} aria-label={tr("Back to Pages", "Kembali ke Pages")}>
              <Icon name="chevronLeft" size={14} />
              <span>{tr("Back", "Kembali")}</span>
            </button>
          )}
          <strong>DESIGN.md</strong>
        </div>
        <div className="ds-lock">
          {projectDir && (
            <span className={`ds-lock-status ${state}`}>
              {state === "locked"
                ? tr("Locked for agents", "Terkunci untuk agen")
                : state === "stale"
                  ? tr("Differs from the locked version", "Berbeda dari versi terkunci")
                  : tr("Not locked yet", "Belum dikunci")}
            </span>
          )}
          {projectDir && (
            <button type="button" className="ds-copy" disabled={saving || state === "locked"} onClick={() => void lock()}>
              {state === "stale" ? tr("Update lock", "Perbarui kunci") : tr("Lock as agent reference", "Kunci sebagai acuan agen")}
            </button>
          )}
          <button type="button" className="ds-copy primary" onClick={() => copy("all", spec)}>
            {copied === "all" ? tr("Copied", "Disalin") : tr("Copy all", "Salin semua")}
          </button>
        </div>
      </header>
      {SECTION_IDS.map((id) => {
        const Section = SECTIONS[id];
        return <Section key={id} ds={ds} ctx={ctx} />;
      })}
    </div>
  );
}
