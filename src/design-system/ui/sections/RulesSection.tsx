import { useLang } from "../../../i18n";
import { sectionMarkdown } from "../../markdown";
import type { SectionProps } from "../context";
import { SectionShell } from "../Section";

export function RulesSection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  return (
    <SectionShell id="rules" icon="check" title={tr("Do's and Don'ts", "Lakukan dan Hindari")} markdown={sectionMarkdown("rules", ds)} ctx={ctx}>
      <p className="ds-lede">
        {tr(
          "Constraints that keep future generations aligned with this system.",
          "Batasan agar hasil berikutnya tetap sejalan dengan sistem ini.",
        )}
      </p>
      <div className="ds-rules">
        <div className="ds-rule-col do">
          <strong>{tr("Do", "Lakukan")}</strong>
          <ul>{ds.rules.dos.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
        <div className="ds-rule-col dont">
          <strong>{tr("Don't", "Hindari")}</strong>
          <ul>{ds.rules.donts.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      </div>
    </SectionShell>
  );
}
