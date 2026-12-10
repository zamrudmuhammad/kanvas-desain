import type { DesignSystem } from "../types";

/** What every section needs besides the data: editing hooks and the shared clipboard. */
export interface PanelContext {
  canEdit: boolean;
  html: string;
  applyHtml: (html: string) => void;
  copied: string | null;
  copy: (key: string, text: string) => void;
}

export interface SectionProps {
  ds: DesignSystem;
  ctx: PanelContext;
}
