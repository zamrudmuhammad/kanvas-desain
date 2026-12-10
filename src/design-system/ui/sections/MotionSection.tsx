import { useLang } from "../../../i18n";
import { sectionMarkdown } from "../../markdown";
import type { SectionProps } from "../context";
import { SectionShell, SubHead } from "../Section";

function Chips({ items }: { items: string[] }) {
  return (
    <div className="ds-chips">
      {items.map((i) => (
        <span key={i} className="ds-pill">{i}</span>
      ))}
    </div>
  );
}

export function MotionSection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  const m = ds.motion;
  const groups: [string, string[]][] = [
    [tr("Durations", "Durasi"), m.durations],
    [tr("Easings", "Easing"), m.easings],
    [tr("Hover patterns", "Pola hover"), m.hover],
    [tr("Scroll patterns", "Pola scroll"), m.scroll],
  ];
  return (
    <SectionShell id="motion" icon="gauge" title={tr("Motion", "Gerak")} meta={m.level} markdown={sectionMarkdown("motion", ds)} ctx={ctx}>
      <p className="ds-lede">{m.summary}</p>
      {groups.map(([label, items]) =>
        items.length > 0 ? (
          <div key={label}>
            <SubHead>{label}</SubHead>
            <Chips items={items} />
          </div>
        ) : null,
      )}
    </SectionShell>
  );
}
