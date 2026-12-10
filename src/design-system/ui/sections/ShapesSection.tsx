import { useLang } from "../../../i18n";
import { sectionMarkdown } from "../../markdown";
import type { SectionProps } from "../context";
import { SectionShell, SubHead } from "../Section";

export function ShapesSection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  const { shapes, icons } = ds;
  return (
    <SectionShell id="shapes" icon="settings" title={tr("Shapes", "Bentuk")} meta={shapes.primary !== null ? `${shapes.primary}px` : undefined} markdown={sectionMarkdown("shapes", ds)} ctx={ctx}>
      {shapes.radii.length === 0 ? (
        <p className="ds-empty">{tr("No radii detected.", "Belum ada radius terdeteksi.")}</p>
      ) : (
        <>
          <SubHead>{tr("Radius family", "Keluarga radius")}</SubHead>
          <div className="ds-radii">
            {shapes.radii.map((r) => (
              <div key={r} className="ds-radius">
                <span style={{ borderTopLeftRadius: Math.min(r, 28) }} />
                <strong>{r >= 9999 ? "9999px" : `${r}px`}</strong>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="ds-tiles">
        {shapes.primary !== null && (
          <div className="ds-tile">
            <small>{tr("Primary radius", "Radius utama")}</small>
            <strong>{shapes.primary}px</strong>
          </div>
        )}
        {icons.treatment && (
          <div className="ds-tile">
            <small>{tr("Icon treatment", "Gaya ikon")}</small>
            <strong>{icons.treatment}</strong>
          </div>
        )}
        {icons.sets.length > 0 && (
          <div className="ds-tile">
            <small>{tr("Icon sets", "Set ikon")}</small>
            <strong>{icons.sets.join(", ")}</strong>
          </div>
        )}
      </div>
    </SectionShell>
  );
}
