import { useLang } from "../../../i18n";
import { sectionMarkdown } from "../../markdown";
import type { SectionProps } from "../context";
import { SectionShell } from "../Section";

export function OverviewSection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  const layout = ds.overview.find((o) => o.label === "Layout")?.value;
  return (
    <SectionShell id="overview" icon="panel" title={tr("Overview", "Ringkasan")} meta={layout} markdown={sectionMarkdown("overview", ds)} ctx={ctx}>
      <div className="ds-tiles">
        {ds.overview.map((item) => (
          <div key={item.label} className="ds-tile">
            <small>{item.label}</small>
            <strong>{item.value}</strong>
          </div>
        ))}
      </div>
    </SectionShell>
  );
}
