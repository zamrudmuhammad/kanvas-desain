import { readableOn } from "../../color";
import { useLang } from "../../../i18n";
import { replaceHexColorInHtml } from "../../edit";
import { sectionMarkdown } from "../../markdown";
import type { SectionProps } from "../context";
import { SectionShell, SubHead } from "../Section";

const ROLE_LABEL = {
  primary: ["Primary", "Utama"],
  secondary: ["Secondary", "Sekunder"],
  tertiary: ["Tertiary", "Tersier"],
  neutral: ["Neutral", "Netral"],
} as const;

export function ColorsSection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  return (
    <SectionShell id="colors" icon="sparkle" title={tr("Colors", "Warna")} markdown={sectionMarkdown("colors", ds)} ctx={ctx}>
      {ds.palettes.length === 0 ? (
        <p className="ds-empty">{tr("No colors detected yet.", "Belum ada warna terdeteksi.")}</p>
      ) : (
        <div className="ds-palettes">
          {ds.palettes.map((palette) => {
            const [en, id] = ROLE_LABEL[palette.role];
            return (
              <div key={palette.role} className="ds-palette">
                <button
                  type="button"
                  className="ds-palette-base"
                  style={{ background: palette.base, color: readableOn(palette.base) }}
                  onClick={() => ctx.copy(palette.base, palette.base)}
                  title={tr(`Copy ${palette.base}`, `Salin ${palette.base}`)}
                >
                  <span>{tr(en, id)}</span>
                  <code>{ctx.copied === palette.base ? tr("Copied", "Disalin") : palette.base}</code>
                </button>
                <div className="ds-scale">
                  {palette.scale.map((s) => (
                    <button
                      key={s.step}
                      type="button"
                      className={s.step === 500 ? "ds-step base" : "ds-step"}
                      style={{ background: s.hex }}
                      onClick={() => ctx.copy(s.hex, s.hex)}
                      title={`${s.step} · ${s.hex}`}
                      aria-label={`${tr(en, id)} ${s.step} ${s.hex}`}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {ds.colors.length > 0 && (
        <>
          <SubHead>{ctx.canEdit ? tr("Detected colors · click to edit", "Warna terdeteksi · klik untuk ubah") : tr("Detected colors", "Warna terdeteksi")}</SubHead>
          <div className="ds-chips">
            {ds.colors.map((hex) => (
              <label key={hex} className="ds-chip">
                <span className="ds-chip-swatch" style={{ background: hex }} />
                <code>{hex}</code>
                {ctx.canEdit && (
                  <input
                    type="color"
                    value={hex}
                    aria-label={tr(`Change ${hex}`, `Ubah ${hex}`)}
                    onChange={(e) => ctx.applyHtml(replaceHexColorInHtml(ctx.html, hex, e.target.value.toUpperCase()))}
                  />
                )}
              </label>
            ))}
          </div>
        </>
      )}
    </SectionShell>
  );
}
