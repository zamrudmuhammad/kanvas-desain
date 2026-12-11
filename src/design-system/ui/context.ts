import type { DesignSystem, PageHead } from "../types";

/** What every section needs besides the data: editing hooks and the shared clipboard. */
export interface PanelContext {
  canEdit: boolean;
  html: string;
  applyHtml: (html: string) => void;
  copied: string | null;
  copy: (key: string, text: string) => void;
  /** Page head carrying the locked tokens, used to preview standard components. */
  standardHead: PageHead;
}

export interface SectionProps {
  ds: DesignSystem;
  ctx: PanelContext;
}
