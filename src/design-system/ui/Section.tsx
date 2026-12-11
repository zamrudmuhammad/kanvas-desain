import type { ReactNode } from "react";
import { useLang } from "../../i18n";
import { Icon, type IconName } from "../../icons";
import type { PanelContext } from "./context";

interface SectionShellProps {
  id: string;
  icon: IconName;
  title: string;
  meta?: string;
  /** Markdown copied by the section's Copy button. */
  markdown: string;
  ctx: PanelContext;
  /** Controls shown in the header, just before Copy. */
  actions?: ReactNode;
  children: ReactNode;
}

/** Shared frame: icon, title, optional meta text and a Copy button. */
export function SectionShell({ id, icon, title, meta, markdown, ctx, actions, children }: SectionShellProps) {
  const { tr } = useLang();
  const key = `section:${id}`;
  return (
    <section className="ds-section" aria-labelledby={`ds-${id}`}>
      <header className="ds-section-head">
        <span className="ds-section-icon">
          <Icon name={icon} size={14} />
        </span>
        <h3 id={`ds-${id}`}>{title}</h3>
        {meta && <span className="ds-meta">{meta}</span>}
        {actions && <div className="ds-section-actions">{actions}</div>}
        <button type="button" className="ds-copy" onClick={() => ctx.copy(key, markdown)}>
          {ctx.copied === key ? tr("Copied", "Disalin") : tr("Copy", "Salin")}
        </button>
      </header>
      {children}
    </section>
  );
}

export function SubHead({ children }: { children: ReactNode }) {
  return <h4 className="ds-subhead">{children}</h4>;
}
