import { useLang } from "../../../i18n";
import { sectionMarkdown } from "../../markdown";
import { BUTTON_SPECS } from "../../tokens";
import type { SectionProps } from "../context";
import { PagePreview } from "../PagePreview";
import { SectionShell } from "../Section";

export function ButtonsSection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  return (
    <SectionShell
      id="buttons"
      icon="cornerUpRight"
      title={tr("Buttons", "Tombol")}
      meta={tr(`${ds.buttonTotal} styles`, `${ds.buttonTotal} gaya`)}
      markdown={sectionMarkdown("buttons", ds)}
      ctx={ctx}
    >
      <span className="ds-subhead">{tr("Standard · from tokens", "Standar · dari token")}</span>
      <div className="ds-rows">
        {BUTTON_SPECS.map((spec) => (
          <div key={spec.className} className="ds-row">
            <div className="ds-row-preview">
              <PagePreview head={ctx.standardHead} body={spec.html} label={spec.label} />
            </div>
            <div className="ds-row-meta">
              <span className="ds-tag">{spec.className}</span>
              <button type="button" className="ds-copy" onClick={() => ctx.copy(`std:${spec.label}`, spec.html)}>
                {ctx.copied === `std:${spec.label}` ? tr("Copied", "Disalin") : tr("Copy HTML", "Salin HTML")}
              </button>
            </div>
          </div>
        ))}
      </div>
      <span className="ds-subhead">{tr("Detected on this page", "Terdeteksi di halaman ini")}</span>
      {ds.buttons.length === 0 ? (
        <p className="ds-empty">{tr("No buttons detected.", "Belum ada tombol terdeteksi.")}</p>
      ) : (
        <div className="ds-rows">
          {ds.buttons.map((button, i) => (
            <div key={`${button.label}-${i}`} className="ds-row">
              <div className="ds-row-preview">
                <PagePreview head={ds.head} body={button.html} label={button.label} />
              </div>
              <div className="ds-row-meta">
                <span className="ds-tag">{button.variant}</span>
                <button type="button" className="ds-copy" onClick={() => ctx.copy(`button:${i}`, button.html)}>
                  {ctx.copied === `button:${i}` ? tr("Copied", "Disalin") : tr("Copy HTML", "Salin HTML")}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </SectionShell>
  );
}
