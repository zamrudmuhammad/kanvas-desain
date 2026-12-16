import type { LayoutIssue } from "../flow/layoutCheck";
import { useLang } from "../i18n";
import { Icon } from "../icons";

/** The size in a page card's name row, or a warning when the rendered page does not fit its frame. */
export function PageCardSize({ width, height, issues }: { width: number; height: number; issues?: LayoutIssue[] }) {
  const { tr } = useLang();
  if (!issues?.length) return <span className="ws-page-card-size">{`${width}×${height}`}</span>;
  const first =
    issues.find((issue) => issue.kind === "overflow" || issue.kind === "wide") ??
    issues.find((issue) => issue.kind === "clipped") ??
    issues.find((issue) => issue.kind === "edge") ??
    issues[0];
  const label = {
    overflow: tr("Overflows", "Meluber"),
    wide: tr("Overflows", "Meluber"),
    edge: tr("Too close to edge", "Mepet tepi"),
    clipped: tr("Text cut off", "Teks terpotong"),
    small: tr("Small text", "Teks kecil"),
  }[first.kind];
  return (
    <span className="ws-page-card-misfit" title={issues.map((issue) => issue.detail).join("\n")}>
      <Icon name="alert" size={10} />
      {label}
    </span>
  );
}
