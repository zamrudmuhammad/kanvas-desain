import { useLang } from "../../../i18n";
import { sectionMarkdown } from "../../markdown";
import type { SectionProps } from "../context";
import { SectionShell, SubHead } from "../Section";

const BAR_MAX = 96;

function Bars({ values, max }: { values: number[]; max: number }) {
  return (
    <div className="ds-bars">
      {values.map((px) => (
        <div key={px} className="ds-bar">
          <strong>{px}px</strong>
          <span style={{ width: Math.max(2, (px / max) * BAR_MAX) }} />
        </div>
      ))}
    </div>
  );
}

export function SpacingSection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  const { spacing } = ds;
  const max = Math.max(1, ...spacing.scale, ...spacing.gaps, spacing.cardPadding ?? 0);
  return (
    <SectionShell id="spacing" icon="sliders" title={tr("Spacing", "Jarak")} meta={tr(`${spacing.base}px base`, `basis ${spacing.base}px`)} markdown={sectionMarkdown("spacing", ds)} ctx={ctx}>
      {spacing.scale.length === 0 ? (
        <p className="ds-empty">{tr("No spacing values detected.", "Belum ada nilai jarak terdeteksi.")}</p>
      ) : (
        <>
          <SubHead>{tr("Scale", "Skala")}</SubHead>
          <Bars values={spacing.scale} max={max} />
          {spacing.gaps.length > 0 && (
            <>
              <SubHead>{tr("Gaps", "Celah")}</SubHead>
              <Bars values={spacing.gaps} max={max} />
            </>
          )}
          {spacing.cardPadding !== null && (
            <>
              <SubHead>{tr("Card padding", "Padding kartu")}</SubHead>
              <Bars values={[spacing.cardPadding]} max={max} />
            </>
          )}
        </>
      )}
    </SectionShell>
  );
}
