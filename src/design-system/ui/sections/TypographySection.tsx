import { useLang } from "../../../i18n";
import { applyFontPairingToHtml, FONT_PAIRINGS } from "../../edit";
import { sectionMarkdown } from "../../markdown";
import { rem, typeStyles, weightName } from "../../typeScale";
import type { DesignSystem, TypeSpec } from "../../types";
import type { SectionProps } from "../context";
import { PagePreview } from "../PagePreview";
import { PairingPicker } from "../PairingPicker";
import { SectionShell, SubHead } from "../Section";


/** The type scale as a table whose samples use the real `.text-*` classes, exactly as agents must write them. */
function scaleHtml(ds: DesignSystem): string {
  const all = typeStyles(ds);
  const half = Math.ceil(all.length / 2);
  const row = (s: (typeof all)[number]) => `<div class="scale-row">
  <div class="scale-sample text-${s.id}">${s.label}</div>
  <div class="scale-meta"><span>${weightName(s.weight)}</span><span>Size ${rem(s.size)}</span><span>Height ${rem(s.line)}</span><span>Spacing ${rem(s.tracking)}</span></div>
</div>`;
  const col = (rows: typeof all) => `<div class="scale-col">${rows.map(row).join("")}</div>`;
  return `<style>
  .scale-grid { display: grid; grid-template-columns: minmax(0, 1fr); column-gap: 1.5rem; width: 100%; min-width: 0; }
  @media (min-width: 560px) { .scale-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
  .scale-row { padding: 0.75rem 0; border-top: 1px solid var(--color-border); min-width: 0; }
  .scale-sample { color: var(--color-foreground); overflow-wrap: anywhere; }
  .scale-meta { display: flex; flex-wrap: wrap; gap: 0.25rem 0.75rem; margin-top: 0.375rem; font: 400 0.75rem/1.2 var(--font-body); color: color-mix(in srgb, var(--color-foreground) 60%, transparent); }
</style>
<div class="scale-grid">${col(all.slice(0, half))}${col(all.slice(half))}</div>`;
}

const describe = (s: TypeSpec) =>
  [s.size, s.weight, s.lineHeight, s.letterSpacing].filter((v) => v !== null && v !== "").join(" / ");

export function TypographySection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  const { heading, body } = ds.typography;
  const activePairing = FONT_PAIRINGS.find((pair) => pair.heading.toLowerCase() === heading.family.toLowerCase());
  return (
    <SectionShell
      id="typography"
      icon="edit"
      title={tr("Typography", "Tipografi")}
      markdown={sectionMarkdown("typography", ds)}
      ctx={ctx}
      actions={
        ctx.canEdit ? (
          <PairingPicker
            label={tr("Font pairing", "Pasangan font")}
            value={activePairing ?? null}
            onChange={(pair) => ctx.applyHtml(applyFontPairingToHtml(ctx.html, pair))}
          />
        ) : undefined
      }
    >
      <div className="ds-type">
        {[
          { label: tr("Heading system", "Sistem judul"), spec: heading, weight: 700 },
          { label: tr("Body system", "Sistem isi"), spec: body, weight: 500 },
        ].map(({ label, spec, weight }) => (
          <div className="ds-type-main" key={label}>
            <div className="ds-type-specs">
              <small>{label}</small>
              <p>
                {spec.family}
                {describe(spec) && ` · ${describe(spec)}`}
              </p>
            </div>
            <div className="ds-type-name" style={{ fontFamily: `'${spec.family}', sans-serif`, fontWeight: weight }}>
              {spec.family}
            </div>
          </div>
        ))}
      </div>

      <SubHead>{tr("Type scale · rem", "Skala tipografi · rem")}</SubHead>
      <PagePreview head={ctx.standardHead} body={scaleHtml(ds)} label={tr("Type scale", "Skala tipografi")} />

    </SectionShell>
  );
}
