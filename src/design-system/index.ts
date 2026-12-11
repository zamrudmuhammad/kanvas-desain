/**
 * Design system extraction and editing — the single public entry point.
 *
 *   extract/   pure HTML -> data (one file per concern)
 *   edit.ts    data choices -> HTML
 *   markdown.ts  data -> DESIGN.md
 *   ui/        React panel built from the data
 */
export { extractDesignSystem } from "./extract";
export { applyFontPairingToHtml, FONT_PAIRINGS, replaceHexColorInHtml, type FontPairing } from "./edit";
export { sectionMarkdown, toDesignMarkdown, toSpecMarkdown } from "./markdown";
export { BUTTON_SPECS, buildTokens, buttonCss, previewHead, tokensCss, type TokenGroup } from "./tokens";
export { StylesPanel } from "./ui/StylesPanel";
export * from "./types";
