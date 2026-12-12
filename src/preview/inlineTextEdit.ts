import type { AnnotateTarget } from "../annotate/AnnotateOverlay";

const SKIP_TAGS = new Set([
  "HTML",
  "BODY",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "OPTION",
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "IMG",
  "VIDEO",
  "AUDIO",
  "CANVAS",
  "IFRAME",
]);

function normalizeWs(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function hasDirectText(el: HTMLElement): boolean {
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const child = el.childNodes[i];
    if (child.nodeType === 3 && (child.textContent ?? "").trim().length > 0) {
      return true;
    }
  }
  return false;
}

function findEditableTarget(target: EventTarget | null, doc: Document): HTMLElement | null {
  const raw = target as { nodeType?: number; parentElement?: HTMLElement | null } | null;
  let cur: HTMLElement | null =
    raw?.nodeType === 1
      ? (raw as HTMLElement)
      : raw?.parentElement ?? null;
  while (cur && cur !== doc.body && cur !== doc.documentElement) {
    if (SKIP_TAGS.has(cur.tagName)) return null;
    if (cur.closest("svg")) return null;
    if (hasDirectText(cur)) {
      // Avoid editing huge wrapper containers that mix text with many block children.
      const hasBlockChild = Array.from(cur.children).some((child) => {
        const tag = child.tagName;
        return tag === "DIV" || tag === "SECTION" || tag === "ARTICLE" || tag === "UL" || tag === "OL" || tag === "P" || /^H[1-6]$/.test(tag);
      });
      if (!hasBlockChild) return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

function countEarlierMatches(doc: Document, target: HTMLElement, normalizedText: string): number {
  if (!doc.body) return 0;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let count = 0;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (!parent || SKIP_TAGS.has(parent.tagName) || parent.closest("svg")) continue;
    if (target.contains(node)) return count;
    if (normalizeWs(node.textContent ?? "") === normalizedText) {
      count += 1;
    }
  }
  return count;
}

/**
 * Replaces the `occurrenceIndex`-th static HTML text segment matching `oldText`
 * (outside `<script>`, `<style>`, and comments) without reformatting the document.
 */
export function replaceHtmlText(
  html: string,
  oldText: string,
  newText: string,
  occurrenceIndex: number,
): string | null {
  const target = normalizeWs(oldText);
  if (!target) return null;

  // Match HTML comments, script/style blocks, tags, or text segments between tags.
  const tokenRe = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<[^>]+>|([^<]+)/gi;
  let matchIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(html)) !== null) {
    const textChunk = match[1];
    if (textChunk === undefined) continue;
    if (normalizeWs(decodeBasicEntities(textChunk)) !== target) continue;

    if (matchIndex === occurrenceIndex) {
      const leading = textChunk.match(/^\s*/)?.[0] ?? "";
      const trailing = textChunk.match(/\s*$/)?.[0] ?? "";
      const replacement = `${leading}${escapeHtmlText(newText)}${trailing}`;
      return html.slice(0, match.index) + replacement + html.slice(match.index + textChunk.length);
    }
    matchIndex += 1;
  }

  return null;
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
  "path",
  "circle",
  "rect",
  "line",
  "polygon",
  "polyline",
  "ellipse",
  "stop",
  "use",
]);

interface TagSpan {
  tag: string;
  start: number;
  end: number;
  openEnd: number;
  closeStart: number;
}

function findBodyRange(html: string): { start: number; end: number } {
  const openMatch = /<body\b[^>]*>/i.exec(html);
  if (!openMatch) return { start: 0, end: html.length };
  const closeIdx = html.toLowerCase().lastIndexOf("</body>");
  return {
    start: openMatch.index + openMatch[0].length,
    end: closeIdx >= openMatch.index ? closeIdx : html.length,
  };
}

function scanTagSpans(html: string, rangeStart: number, rangeEnd: number): TagSpan[] {
  const spans: TagSpan[] = [];
  const stack: { tag: string; start: number; openEnd: number }[] = [];
  const re = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<\/?([a-zA-Z][a-zA-Z0-9:-]*)\b[^>]*\/?>/gi;
  re.lastIndex = rangeStart;

  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    if (match.index >= rangeEnd) break;
    const raw = match[0];
    const tagName = match[1]?.toLowerCase();
    if (!tagName) continue;

    if (raw.startsWith("</")) {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].tag === tagName) {
          const opened = stack[i];
          stack.length = i;
          spans.push({
            tag: tagName,
            start: opened.start,
            end: match.index + raw.length,
            openEnd: opened.openEnd,
            closeStart: match.index,
          });
          break;
        }
      }
    } else if (!raw.endsWith("/>") && !VOID_TAGS.has(tagName)) {
      stack.push({
        tag: tagName,
        start: match.index,
        openEnd: match.index + raw.length,
      });
    } else if (stack.length === 0) {
      spans.push({
        tag: tagName,
        start: match.index,
        end: match.index + raw.length,
        openEnd: match.index + raw.length,
        closeStart: match.index + raw.length,
      });
    }
  }
  return spans;
}

function getDirectChildRanges(html: string, innerStart: number, innerEnd: number): { start: number; end: number }[] {
  const children: { start: number; end: number }[] = [];
  let depth = 0;
  let currentStart = -1;
  const re = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<\/?([a-zA-Z][a-zA-Z0-9:-]*)\b[^>]*\/?>/gi;
  re.lastIndex = innerStart;

  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    if (match.index >= innerEnd) break;
    const raw = match[0];
    const tagName = match[1]?.toLowerCase();
    if (!tagName) continue;

    if (raw.startsWith("</")) {
      if (depth > 0) depth -= 1;
      if (depth === 0 && currentStart !== -1) {
        children.push({ start: currentStart, end: match.index + raw.length });
        currentStart = -1;
      }
    } else if (raw.endsWith("/>") || VOID_TAGS.has(tagName)) {
      if (depth === 0) {
        children.push({ start: match.index, end: match.index + raw.length });
      }
    } else {
      if (depth === 0) currentStart = match.index;
      depth += 1;
    }
  }
  return children;
}

/**
 * Reorders direct static HTML children inside the `parentBodyIndex`-th `<parentTag>`
 * inside `<body>` while preserving surrounding indentation and formatting.
 */
export function reorderHtmlSibling(
  html: string,
  parentTag: string,
  parentBodyIndex: number,
  fromIndex: number,
  toIndex: number,
  expectedChildCount: number,
): string | null {
  if (fromIndex === toIndex) return null;
  const body = findBodyRange(html);
  const tagLower = parentTag.toLowerCase();

  let innerStart = body.start;
  let innerEnd = body.end;

  if (tagLower !== "body") {
    const spans = scanTagSpans(html, body.start, body.end).filter((s) => s.tag === tagLower);
    // scanTagSpans pushes spans in closing order; sort by opening position to match DOM order.
    spans.sort((a, b) => a.start - b.start);
    const parentSpan = spans[parentBodyIndex];
    if (!parentSpan) return null;
    innerStart = parentSpan.openEnd;
    innerEnd = parentSpan.closeStart;
  }

  const childRanges = getDirectChildRanges(html, innerStart, innerEnd);
  if (childRanges.length !== expectedChildCount) return null;
  if (fromIndex < 0 || fromIndex >= childRanges.length || toIndex < 0 || toIndex >= childRanges.length) {
    return null;
  }

  const slices = childRanges.map((r) => html.slice(r.start, r.end));
  const [moved] = slices.splice(fromIndex, 1);
  slices.splice(toIndex, 0, moved);

  let nextHtml = html;
  for (let i = childRanges.length - 1; i >= 0; i -= 1) {
    const range = childRanges[i];
    nextHtml = nextHtml.slice(0, range.start) + slices[i] + nextHtml.slice(range.end);
  }
  return nextHtml;
}

function findReorderTarget(
  target: EventTarget | null,
  doc: Document,
): { item: HTMLElement; container: HTMLElement; index: number } | null {
  const win = doc.defaultView;
  if (!win || !doc.body) return null;
  const raw = target as { nodeType?: number; parentElement?: HTMLElement | null } | null;
  let cur: HTMLElement | null =
    raw?.nodeType === 1 ? (raw as HTMLElement) : raw?.parentElement ?? null;

  while (cur && cur !== doc.body && cur !== doc.documentElement) {
    const parent = cur.parentElement;
    if (parent && parent !== doc.documentElement) {
      const parentDisplay = win.getComputedStyle(parent).display;
      const curStyle = win.getComputedStyle(cur);
      const isPinned = curStyle.position === "absolute" || curStyle.position === "fixed";
      const isFlexOrGrid =
        parentDisplay === "flex" ||
        parentDisplay === "inline-flex" ||
        parentDisplay === "grid" ||
        parentDisplay === "inline-grid";
      const isBlockFlow =
        (parentDisplay === "block" || parentDisplay === "flow-root") &&
        curStyle.display !== "inline";
      if (!isPinned && (isFlexOrGrid || isBlockFlow) && parent.children.length >= 2) {
        const siblings = Array.from(parent.children) as HTMLElement[];
        const idx = siblings.indexOf(cur);
        if (idx !== -1 && !SKIP_TAGS.has(cur.tagName)) {
          return { item: cur, container: parent, index: idx };
        }
      }
    }
    cur = parent;
  }
  return null;
}

function getBodyTagIndex(doc: Document, target: HTMLElement): number {
  if (!doc.body || target === doc.body) return 0;
  const all = doc.body.getElementsByTagName(target.tagName);
  for (let i = 0; i < all.length; i += 1) {
    if (all[i] === target) return i;
  }
  return -1;
}

export interface InlineTextEditorOptions {
  canEdit: () => boolean;
  isTextEditMode: () => boolean;
  getHtml: () => string | undefined;
  onCommit: (nextHtml: string) => void | Promise<void>;
  onUndo?: () => boolean;
  onRedo?: () => boolean;
  /** The star on an element: the app opens its annotation on that element (the same box as Annotate). */
  onAnnotate?: (target: AnnotateTarget) => void;
}

/**
 * Enables inline text editing inside a same-origin prototype iframe:
 * - Double-click edits static text while keeping prototype links interactive.
 * - When `isTextEditMode()` is active, prototype clicks are paused so single-click
 *   can directly edit text even inside buttons and links.
 */
export function attachInlineTextEditor(doc: Document, opts: InlineTextEditorOptions): void {
  if (doc.documentElement?.dataset.kanvasInlineEdit === "1") return;
  if (doc.documentElement) doc.documentElement.dataset.kanvasInlineEdit = "1";

  let editingEl: HTMLElement | null = null;
  let suppressNextClick = false;
  let hoverBox: HTMLDivElement | null = null;
  let hoverLabel: HTMLDivElement | null = null;
  let hoverGrip: HTMLSpanElement | null = null;
  let hoverText: HTMLSpanElement | null = null;
  let hoverAiBtn: HTMLButtonElement | null = null;
  let hoveredElement: HTMLElement | null = null;
  let hoveredReorder: { item: HTMLElement; container: HTMLElement; index: number } | null = null;
  let dragState: {
    startX: number;
    startY: number;
    item: HTMLElement;
    container: HTMLElement;
    fromIndex: number;
    toIndex: number;
    dragging: boolean;
    prevOpacity: string;
    indicator: HTMLDivElement | null;
  } | null = null;

  const startReorderDrag = (
    hit: { item: HTMLElement; container: HTMLElement; index: number },
    clientX: number,
    clientY: number,
    immediate: boolean,
  ) => {
    dragState = {
      startX: clientX,
      startY: clientY,
      item: hit.item,
      container: hit.container,
      fromIndex: hit.index,
      toIndex: hit.index,
      dragging: immediate,
      prevOpacity: hit.item.style.opacity,
      indicator: null,
    };
    if (immediate) {
      hideHoverBox();
      hit.item.style.opacity = "0.45";
      const line = doc.createElement("div");
      line.style.position = "fixed";
      line.style.pointerEvents = "none";
      line.style.zIndex = "999999";
      line.style.background = "#2358d6";
      line.style.borderRadius = "999px";
      doc.body.appendChild(line);
      dragState.indicator = line;
    }
  };

  const hideHoverBox = () => {
    if (hoverBox) hoverBox.style.display = "none";
    hoveredElement = null;
    hoveredReorder = null;
  };

  const showHoverBox = (
    el: HTMLElement,
    tagText: string,
    reorderTarget: { item: HTMLElement; container: HTMLElement; index: number } | null,
  ) => {
    if (!doc.body) return;
    if (!hoverBox) {
      hoverBox = doc.createElement("div");
      hoverBox.style.position = "fixed";
      hoverBox.style.pointerEvents = "none";
      hoverBox.style.zIndex = "999998";
      hoverBox.style.border = "1.5px solid #2358d6";
      hoverBox.style.borderRadius = "6px";
      hoverBox.style.background = "rgba(35, 88, 214, 0.04)";
      hoverBox.style.boxSizing = "border-box";
      hoverBox.style.transition = "top 60ms ease, left 60ms ease, width 60ms ease, height 60ms ease";

      hoverLabel = doc.createElement("div");
      hoverLabel.style.position = "absolute";
      hoverLabel.style.left = "-1.5px";
      hoverLabel.style.display = "inline-flex";
      hoverLabel.style.alignItems = "center";
      hoverLabel.style.gap = "4px";
      hoverLabel.style.padding = "2px 7px";
      hoverLabel.style.background = "#2358d6";
      hoverLabel.style.color = "#ffffff";
      hoverLabel.style.font = '600 10px/14px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      hoverLabel.style.letterSpacing = "0.02em";
      hoverLabel.style.whiteSpace = "nowrap";
      hoverLabel.style.pointerEvents = "auto";
      hoverLabel.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || !hoveredReorder || !opts.canEdit() || !opts.isTextEditMode()) return;
        e.preventDefault();
        e.stopPropagation();
        startReorderDrag(hoveredReorder, e.clientX, e.clientY, true);
      });

      hoverGrip = doc.createElement("span");
      hoverGrip.title = "Drag to reorder";
      hoverGrip.style.display = "inline-flex";
      hoverGrip.style.alignItems = "center";
      hoverGrip.style.justifyContent = "center";
      hoverGrip.style.width = "12px";
      hoverGrip.style.height = "12px";
      hoverGrip.style.opacity = "0.95";
      hoverGrip.innerHTML =
        '<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">' +
        '<circle cx="2" cy="2" r="0.9"/><circle cx="5" cy="2" r="0.9"/><circle cx="8" cy="2" r="0.9"/>' +
        '<circle cx="2" cy="5" r="0.9"/><circle cx="5" cy="5" r="0.9"/><circle cx="8" cy="5" r="0.9"/>' +
        '<circle cx="2" cy="8" r="0.9"/><circle cx="5" cy="8" r="0.9"/><circle cx="8" cy="8" r="0.9"/>' +
        "</svg>";

      hoverText = doc.createElement("span");
      hoverLabel.appendChild(hoverGrip);
      hoverLabel.appendChild(hoverText);
      hoverBox.appendChild(hoverLabel);

      hoverAiBtn = doc.createElement("button");
      hoverAiBtn.type = "button";
      hoverAiBtn.title = "Annotate this element and ask the agent";
      hoverAiBtn.style.position = "absolute";
      hoverAiBtn.style.right = "-1.5px";
      hoverAiBtn.style.display = "inline-flex";
      hoverAiBtn.style.alignItems = "center";
      hoverAiBtn.style.justifyContent = "center";
      hoverAiBtn.style.gap = "3px";
      hoverAiBtn.style.padding = "2px 6px";
      hoverAiBtn.style.border = "0";
      hoverAiBtn.style.background = "#2358d6";
      hoverAiBtn.style.color = "#ffffff";
      hoverAiBtn.style.font = '600 10px/14px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      hoverAiBtn.style.pointerEvents = "auto";
      hoverAiBtn.style.cursor = "pointer";
      hoverAiBtn.innerHTML =
        '<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
        '<path d="M8 1l1.7 4.7L14.5 7.5 9.7 9.3 8 14 6.3 9.3 1.5 7.5l4.8-1.8L8 1z"/>' +
        "</svg>";
      hoverAiBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      hoverAiBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!hoveredElement || !opts.onAnnotate) return;
        const targetEl = hoveredElement;
        // Where the element is in the app: the frame's own place on the screen, scaled like the frame is.
        const r = targetEl.getBoundingClientRect();
        const frame = doc.defaultView?.frameElement as HTMLIFrameElement | null;
        let rect = { x: r.left, y: r.top, width: r.width, height: r.height };
        if (frame) {
          const ir = frame.getBoundingClientRect();
          const scaleX = ir.width / (frame.offsetWidth || ir.width || 1);
          const scaleY = ir.height / (frame.offsetHeight || ir.height || 1);
          rect = {
            x: ir.left + r.left * scaleX,
            y: ir.top + r.top * scaleY,
            width: Math.max(8, r.width * scaleX),
            height: Math.max(8, r.height * scaleY),
          };
        }
        const tag = targetEl.tagName.toLowerCase();
        const textPreview = normalizeWs(targetEl.textContent ?? "");
        const shortText = textPreview.length > 28 ? `${textPreview.slice(0, 28)}…` : textPreview;
        const label = shortText ? `<${tag}> ${shortText}` : `<${tag}>`;
        opts.onAnnotate({ element: targetEl, rect, label, frameTitle: frame?.title || null });
        hideHoverBox();
      });
      hoverBox.appendChild(hoverAiBtn);

      doc.body.appendChild(hoverBox);
    }

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      hideHoverBox();
      return;
    }

    hoveredElement = el;
    hoveredReorder = reorderTarget;
    hoverBox.style.display = "block";
    hoverBox.style.left = `${rect.left - 2}px`;
    hoverBox.style.top = `${rect.top - 2}px`;
    hoverBox.style.width = `${rect.width + 4}px`;
    hoverBox.style.height = `${rect.height + 4}px`;

    if (hoverGrip) {
      hoverGrip.style.display = reorderTarget ? "inline-flex" : "none";
    }
    if (hoverText) {
      hoverText.textContent = tagText;
    }
    if (hoverLabel) {
      hoverLabel.style.cursor = reorderTarget ? "grab" : "default";
      if (rect.top < 22) {
        hoverLabel.style.top = "0";
        hoverLabel.style.bottom = "auto";
        hoverLabel.style.borderRadius = "0 0 4px 0";
      } else {
        hoverLabel.style.bottom = "calc(100% - 2px)";
        hoverLabel.style.top = "auto";
        hoverLabel.style.borderRadius = "4px 4px 0 0";
      }
    }
    if (hoverAiBtn) {
      hoverAiBtn.style.display = opts.onAnnotate ? "inline-flex" : "none";
      if (rect.top < 22) {
        hoverAiBtn.style.top = "0";
        hoverAiBtn.style.bottom = "auto";
        hoverAiBtn.style.borderRadius = "0 0 0 4px";
      } else {
        hoverAiBtn.style.bottom = "calc(100% - 2px)";
        hoverAiBtn.style.top = "auto";
        hoverAiBtn.style.borderRadius = "4px 4px 0 0";
      }
    }
  };

  const beginEdit = (el: HTMLElement, selectAll: boolean) => {
    const oldText = normalizeWs(el.textContent ?? "");
    if (!oldText) return;
    hideHoverBox();

    const occurrenceIndex = countEarlierMatches(doc, el, oldText);
    const originalRaw = el.textContent ?? "";
    const prevStyles = {
      outline: el.style.outline,
      outlineOffset: el.style.outlineOffset,
      borderRadius: el.style.borderRadius,
      cursor: el.style.cursor,
    };

    editingEl = el;
    el.contentEditable = "true";
    el.style.outline = "2px solid #2358d6";
    el.style.outlineOffset = "2px";
    el.style.borderRadius = el.style.borderRadius || "4px";
    el.style.cursor = "text";
    el.focus();

    if (selectAll) {
      const selection = doc.getSelection();
      if (selection) {
        const range = doc.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }

    let cancelled = false;

    const cleanup = () => {
      el.removeEventListener("keydown", onKeyDown);
      el.removeEventListener("blur", onBlur);
      el.removeAttribute("contenteditable");
      el.style.outline = prevStyles.outline;
      el.style.outlineOffset = prevStyles.outlineOffset;
      el.style.borderRadius = prevStyles.borderRadius;
      el.style.cursor = prevStyles.cursor;
      if (editingEl === el) editingEl = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancelled = true;
        el.textContent = originalRaw;
        el.blur();
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        el.blur();
      }
    };

    const onBlur = () => {
      const nextText = normalizeWs(el.textContent ?? "");
      cleanup();
      if (cancelled || !nextText || nextText === oldText) return;

      const sourceHtml = opts.getHtml();
      if (!sourceHtml) return;
      const updated = replaceHtmlText(sourceHtml, oldText, nextText, occurrenceIndex);
      if (updated && updated !== sourceHtml) {
        void opts.onCommit(updated);
      }
    };

    el.addEventListener("keydown", onKeyDown);
    el.addEventListener("blur", onBlur);
  };

  // Pause prototype link/button clicks while editing or when Text Edit mode is active.
  doc.addEventListener(
    "click",
    (event) => {
      if (suppressNextClick) {
        suppressNextClick = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // The controls of the hover box (the star, the label) are the app's, not the prototype's: they get their own clicks.
      if (hoverBox && hoverBox.style.display === "block" && hoverBox.contains(event.target as Node)) return;
      if (editingEl && editingEl.contains(event.target as Node)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (opts.canEdit() && opts.isTextEditMode()) {
        event.preventDefault();
        event.stopPropagation();
        if (editingEl) {
          editingEl.blur();
        }
        const el = findEditableTarget(event.target, doc);
        if (el) beginEdit(el, true);
      }
    },
    true,
  );

  doc.addEventListener("keydown", (event) => {
    if (editingEl) return;
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) {
      if (opts.onUndo?.()) {
        event.preventDefault();
        event.stopPropagation();
      }
    } else if ((key === "z" && event.shiftKey) || (key === "y" && !event.shiftKey)) {
      if (opts.onRedo?.()) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
  });

  doc.addEventListener("dragstart", (event) => {
    if (opts.canEdit() && opts.isTextEditMode()) {
      event.preventDefault();
    }
  });

  doc.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || !opts.canEdit() || !opts.isTextEditMode() || editingEl) return;
    if (hoverBox && hoverBox.contains(event.target as Node)) return;
    const hit = findReorderTarget(event.target, doc);
    if (!hit) return;
    startReorderDrag(hit, event.clientX, event.clientY, false);
  });

  doc.addEventListener("mouseleave", hideHoverBox);

  doc.addEventListener("mousemove", (event) => {
    if (!dragState) {
      if (!opts.canEdit() || !opts.isTextEditMode() || editingEl) {
        hideHoverBox();
        return;
      }
      if (hoverBox && hoverBox.contains(event.target as Node)) return;
      if (hoverBox && hoverBox.style.display === "block") {
        for (const handle of [hoverLabel, hoverAiBtn]) {
          if (!handle || handle.style.display === "none") continue;
          const hr = handle.getBoundingClientRect();
          if (
            event.clientX >= hr.left - 8 &&
            event.clientX <= hr.right + 8 &&
            event.clientY >= hr.top - 8 &&
            event.clientY <= hr.bottom + 10
          ) {
            return;
          }
        }
      }
      const editable = findEditableTarget(event.target, doc);
      const reorder = findReorderTarget(event.target, doc);
      if (editable) {
        showHoverBox(editable, editable.tagName, reorder);
        return;
      }
      if (reorder) {
        showHoverBox(reorder.item, `${reorder.item.tagName} · Reorder`, reorder);
        return;
      }
      hideHoverBox();
      return;
    }
    const dist = Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY);
    if (!dragState.dragging) {
      if (dist < 6) return;
      hideHoverBox();
      dragState.dragging = true;
      dragState.item.style.opacity = "0.45";
      const line = doc.createElement("div");
      line.style.position = "fixed";
      line.style.pointerEvents = "none";
      line.style.zIndex = "999999";
      line.style.background = "#2358d6";
      line.style.borderRadius = "999px";
      doc.body.appendChild(line);
      dragState.indicator = line;
    }

    const win = doc.defaultView;
    const style = win?.getComputedStyle(dragState.container);
    const siblings = Array.from(dragState.container.children) as HTMLElement[];
    const isRow = (() => {
      if (style?.display.includes("flex")) return style.flexDirection.startsWith("row");
      if (siblings.length >= 2) {
        const r0 = siblings[0].getBoundingClientRect();
        const r1 = siblings[1].getBoundingClientRect();
        return Math.abs(r1.top - r0.top) < Math.min(r0.height || 1, r1.height || 1) * 0.5;
      }
      return false;
    })();

    let bestIndex = dragState.fromIndex;
    let bestDist = Infinity;
    let bestRect: DOMRect | null = null;
    let placeAfter = false;

    for (let i = 0; i < siblings.length; i += 1) {
      const rect = siblings[i].getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const d = isRow ? Math.hypot(event.clientX - cx, (event.clientY - cy) * 0.5) : Math.abs(event.clientY - cy);
      if (d < bestDist) {
        bestDist = d;
        bestIndex = i;
        bestRect = rect;
        placeAfter = isRow ? event.clientX > cx : event.clientY > cy;
      }
    }

    let targetIndex = placeAfter ? bestIndex + 1 : bestIndex;
    if (targetIndex > dragState.fromIndex) targetIndex -= 1;
    dragState.toIndex = Math.max(0, Math.min(siblings.length - 1, targetIndex));

    if (dragState.indicator && bestRect) {
      if (isRow) {
        const x = placeAfter ? bestRect.right + 2 : bestRect.left - 4;
        dragState.indicator.style.left = `${x}px`;
        dragState.indicator.style.top = `${bestRect.top}px`;
        dragState.indicator.style.width = "3px";
        dragState.indicator.style.height = `${bestRect.height}px`;
      } else {
        const y = placeAfter ? bestRect.bottom + 2 : bestRect.top - 4;
        dragState.indicator.style.left = `${bestRect.left}px`;
        dragState.indicator.style.top = `${y}px`;
        dragState.indicator.style.width = `${bestRect.width}px`;
        dragState.indicator.style.height = "3px";
      }
    }
  });

  doc.addEventListener("mouseup", () => {
    if (!dragState) return;
    const state = dragState;
    dragState = null;

    if (!state.dragging) return;
    suppressNextClick = true;
    window.setTimeout(() => {
      suppressNextClick = false;
    }, 60);

    state.item.style.opacity = state.prevOpacity;
    state.indicator?.remove();

    if (state.fromIndex === state.toIndex) return;
    const expectedCount = state.container.children.length;
    const parentBodyIdx = getBodyTagIndex(doc, state.container);

    // Move in live DOM immediately for instant visual feedback.
    const siblings = Array.from(state.container.children);
    if (state.toIndex >= siblings.length - 1) {
      state.container.appendChild(state.item);
    } else {
      const refIndex = state.toIndex > state.fromIndex ? state.toIndex + 1 : state.toIndex;
      state.container.insertBefore(state.item, siblings[refIndex] ?? null);
    }

    const sourceHtml = opts.getHtml();
    if (!sourceHtml || parentBodyIdx < 0) return;
    const updated = reorderHtmlSibling(
      sourceHtml,
      state.container.tagName,
      parentBodyIdx,
      state.fromIndex,
      state.toIndex,
      expectedCount,
    );
    if (updated && updated !== sourceHtml) {
      void opts.onCommit(updated);
    }
  });

  doc.addEventListener("dblclick", (event) => {
    if (!opts.canEdit()) return;
    if (editingEl) return;

    const el = findEditableTarget(event.target, doc);
    if (!el) return;

    event.preventDefault();
    event.stopPropagation();
    beginEdit(el, true);
  });
}
