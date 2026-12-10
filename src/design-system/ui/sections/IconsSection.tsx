import { useLang } from "../../../i18n";
import { sectionMarkdown } from "../../markdown";
import type { IconSample } from "../../types";
import type { SectionProps } from "../context";
import { PagePreview } from "../PagePreview";
import { SectionShell } from "../Section";

function sampleHtml(sample: IconSample): string {
  if (sample.kind === "iconify") return `<iconify-icon icon="${sample.name}" width="24" height="24"></iconify-icon>`;
  if (sample.kind === "lucide") return `<i data-lucide="${sample.name}" style="width:24px;height:24px"></i>`;
  return sample.html;
}

export function IconsSection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  const { icons } = ds;
  const meta = [icons.sets[0], icons.treatment].filter(Boolean).join(" ");
  return (
    <SectionShell id="icons" icon="grip" title={tr("Icons", "Ikon")} meta={meta || undefined} markdown={sectionMarkdown("icons", ds)} ctx={ctx}>
      {icons.samples.length === 0 ? (
        <p className="ds-empty">{tr("No icons detected.", "Belum ada ikon terdeteksi.")}</p>
      ) : (
        <PagePreview head={ds.head} body={icons.samples.map(sampleHtml).join("\n")} label={tr("Icons", "Ikon")} />
      )}
    </SectionShell>
  );
}
