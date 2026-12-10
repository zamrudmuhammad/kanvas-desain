import { useLang } from "../../../i18n";
import { applyFontPairingToHtml, FONT_PAIRINGS } from "../../edit";
import { sectionMarkdown } from "../../markdown";
import type { TypeSpec } from "../../types";
import type { SectionProps } from "../context";
import { SectionShell, SubHead } from "../Section";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((l) => `${l}${l.toLowerCase()}`);
const NUMBERS = ["01", "02", "03", "04", "05", "06", "07", "08", "09"];

const describe = (s: TypeSpec) =>
  [s.size, s.weight, s.lineHeight, s.letterSpacing].filter((v) => v !== null && v !== "").join(" / ");

export function TypographySection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  const { heading, body } = ds.typography;
  return (
    <SectionShell id="typography" icon="edit" title={tr("Typography", "Tipografi")} markdown={sectionMarkdown("typography", ds)} ctx={ctx}>
      <div className="ds-type">
        <div className="ds-type-main">
          <div className="ds-type-specs">
            <div>
              <small>{tr("Heading system", "Sistem judul")}</small>
              <p>
                {heading.family}
                {describe(heading) && ` · ${describe(heading)}`}
              </p>
            </div>
            <div>
              <small>{tr("Body system", "Sistem isi")}</small>
              <p>
                {body.family}
                {describe(body) && ` · ${describe(body)}`}
              </p>
            </div>
          </div>
          <div className="ds-type-name" style={{ fontFamily: `'${heading.family}', sans-serif` }}>
            {heading.family}
          </div>
        </div>
        <div className="ds-type-glyphs" style={{ fontFamily: `'${body.family}', sans-serif` }}>
          <small>{tr("Letters", "Huruf")}</small>
          <div>{LETTERS.map((l) => <span key={l}>{l}</span>)}</div>
          <small>{tr("Numbers", "Angka")}</small>
          <div>{NUMBERS.map((n) => <span key={n}>{n}</span>)}</div>
        </div>
      </div>

      {ctx.canEdit && (
        <>
          <SubHead>{tr("Font pairings", "Pasangan font")}</SubHead>
          <div className="ds-pairs">
            {FONT_PAIRINGS.map((pair) => (
              <button
                key={pair.id}
                type="button"
                className={heading.family.toLowerCase() === pair.heading.toLowerCase() ? "ds-pair active" : "ds-pair"}
                onClick={() => ctx.applyHtml(applyFontPairingToHtml(ctx.html, pair))}
              >
                <strong>{pair.heading}</strong>
                <small>{pair.body}</small>
              </button>
            ))}
          </div>
        </>
      )}
    </SectionShell>
  );
}
