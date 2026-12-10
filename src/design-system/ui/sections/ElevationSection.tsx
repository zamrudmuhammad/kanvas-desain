import { useLang } from "../../../i18n";
import { sectionMarkdown } from "../../markdown";
import type { SectionProps } from "../context";
import { SectionShell, SubHead } from "../Section";

export function ElevationSection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  const { elevation: e } = ds;
  return (
    <SectionShell id="elevation" icon="panelRight" title={tr("Elevation & Depth", "Kedalaman")} meta={e.style} markdown={sectionMarkdown("elevation", ds)} ctx={ctx}>
      <p className="ds-lede">{e.summary}</p>
      <SubHead>{tr("Techniques", "Teknik")}</SubHead>
      <div className="ds-rows">
        {e.techniques.map((t) => (
          <div key={t.title} className="ds-note">
            <strong>{t.title}</strong>
            <p>{t.description}</p>
          </div>
        ))}
      </div>
      <div
        className="ds-surface"
        style={{
          background: e.sample.background,
          border: e.sample.border,
          boxShadow: e.sample.shadow,
          backdropFilter: e.sample.blur ? `blur(${e.sample.blur})` : undefined,
        }}
      >
        <small>{tr("Surface sample", "Contoh permukaan")}</small>
        <strong>{e.style}</strong>
      </div>
      <div className="ds-tiles">
        <div className="ds-tile">
          <small>{tr("Surface", "Permukaan")}</small>
          <strong>{e.style}</strong>
        </div>
        {e.border && (
          <div className="ds-tile">
            <small>{tr("Border", "Garis tepi")}</small>
            <strong>{e.border}</strong>
          </div>
        )}
        {e.blur && (
          <div className="ds-tile">
            <small>{tr("Blur", "Blur")}</small>
            <strong>{e.blur}</strong>
          </div>
        )}
      </div>
    </SectionShell>
  );
}
