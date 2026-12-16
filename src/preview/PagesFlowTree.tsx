import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { FlowEdge, FlowPage } from "../flow/graph";
import { Icon } from "../icons";
import { deviceFromHtml, type PlacedFrame } from "./frames";
import type { Thumb } from "./pageThumbs";
import { PageCardThumb } from "./PageCardThumb";
import { PageCardSize } from "./PageCardSize";

interface PageGroup {
  id: string;
  name: string;
  items: PlacedFrame[];
}

interface PagesFlowTreeProps {
  groups: PageGroup[];
  edges: FlowEdge[];
  flowPages?: FlowPage[];
  flowStarts?: Record<string, string>;
  activeKey: string | null;
  liveCardKey?: string | null;
  selectedSectionId?: string | null;
  thumbs?: Record<string, Thumb>;
  fixedSizes: Record<string, { width: number; height: number }>;
  htmls: Record<string, string>;
  cardW?: number;
  liveHtml?: boolean;
  onSelect: (key: string) => void;
  onSelectSection?: (sectionId: string) => void;
  onOpen?: (key: string) => void;
  onStyle?: (group: PageGroup) => void;
  onReorderPage?: (groupId: string, fromKey: string, toKey: string) => void;
  pageNotes?: Record<string, { text: string; updatedAt: string }>;
  onOpenNote?: (key: string, anchorEl: HTMLElement) => void;
  renderGroupActions?: (group: PageGroup) => ReactNode;
}

interface TreeEdge {
  id: string;
  from: string;
  to: string;
  nav: boolean;
  label: string;
  spot: { x: number; y: number; width: number; height: number };
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const ACCENT = "#3550e0";

/** Arranges a group's pages into left-to-right workflow columns starting from its Flow Start (or first page). */
function buildGroupColumns(items: PlacedFrame[], edges: FlowEdge[], startId?: string) {
  const keys = new Set(items.map((item) => item.key));
  const byKey = new Map(items.map((item) => [item.key, item]));

  // Keep unique (from -> to) pairs, preferring non-nav links over repeated nav links.
  const pairMap = new Map<string, TreeEdge>();
  for (const edge of edges) {
    if (!keys.has(edge.from) || !keys.has(edge.to) || edge.from === edge.to) continue;
    const pairKey = `${edge.from}=>${edge.to}`;
    const existing = pairMap.get(pairKey);
    if (!existing || (existing.nav && !edge.nav)) {
      pairMap.set(pairKey, { id: edge.id, from: edge.from, to: edge.to, nav: edge.nav, label: edge.label, spot: edge.spot });
    }
  }
  const groupEdges = Array.from(pairMap.values());

  const adj = new Map<string, string[]>();
  for (const edge of groupEdges) {
    if (edge.nav) continue;
    const list = adj.get(edge.from) ?? [];
    list.push(edge.to);
    adj.set(edge.from, list);
  }

  const rootKey = (startId && keys.has(startId) ? startId : undefined) ?? items[0]?.key;
  const depth = new Map<string, number>();
  if (rootKey) {
    const queue: string[] = [rootKey];
    depth.set(rootKey, 0);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const curDepth = depth.get(cur) ?? 0;
      for (const next of adj.get(cur) ?? []) {
        if (!depth.has(next)) {
          depth.set(next, curDepth + 1);
          queue.push(next);
        }
      }
    }
  }

  // Place any pages unreachable by non-nav links in a trailing column so every page stays visible.
  let maxDepth = 0;
  for (const d of depth.values()) maxDepth = Math.max(maxDepth, d);
  const unvisited = items.filter((item) => !depth.has(item.key));
  if (unvisited.length > 0) {
    const fallbackDepth = depth.size > 0 ? maxDepth + 1 : 0;
    for (const item of unvisited) depth.set(item.key, fallbackDepth);
    maxDepth = fallbackDepth;
  }

  const columns: PlacedFrame[][] = Array.from({ length: maxDepth + 1 }, () => []);
  for (const item of items) {
    const col = depth.get(item.key) ?? 0;
    const resolved = byKey.get(item.key);
    if (resolved) columns[col].push(resolved);
  }

  return { rootKey, columns: columns.filter((col) => col.length > 0), groupEdges };
}

function edgePath(
  from: Box,
  to: Box,
  syOverride?: number,
  eyOverride?: number,
): { d: string; start: [number, number] } {
  const sy = syOverride ?? from.y + Math.min(from.h * 0.42, 72);
  const ey = eyOverride ?? to.y + Math.min(to.h * 0.42, 72);
  const stub = 10;

  // Same column: connect bottom <-> top directly with a straight vertical entry
  if (Math.abs(from.x - to.x) < 10) {
    const sx = from.x + from.w * 0.5;
    const ex = to.x + to.w * 0.5;
    if (to.y >= from.y + from.h - 4) {
      const y0 = from.y + from.h;
      const y1 = to.y;
      const d = Math.max(24, (y1 - y0 - stub) * 0.5);
      return { start: [sx, y0], d: `M${sx} ${y0}C${sx} ${y0 + d} ${ex} ${y1 - stub - d} ${ex} ${y1 - stub}L${ex} ${y1}` };
    }
    if (to.y + to.h <= from.y + 4) {
      const y0 = from.y;
      const y1 = to.y + to.h;
      const d = Math.max(24, (y0 - y1 - stub) * 0.5);
      return { start: [sx, y0], d: `M${sx} ${y0}C${sx} ${y0 - d} ${ex} ${y1 + stub + d} ${ex} ${y1 + stub}L${ex} ${y1}` };
    }
  }

  // Forward (left -> right): single smooth S-curve with horizontal entry
  if (to.x >= from.x + from.w - 4) {
    const x0 = from.x + from.w;
    const x1 = to.x;
    const ex = x1 - stub;
    const d = Math.min(180, Math.max(36, (ex - x0) * 0.5, Math.abs(ey - sy) * 0.16));
    return { start: [x0, sy], d: `M${x0} ${sy}C${x0 + d} ${sy} ${ex - d} ${ey} ${ex} ${ey}L${x1} ${ey}` };
  }

  // Backward (right -> left): single smooth S-curve with horizontal entry
  if (to.x + to.w <= from.x + 4) {
    const x0 = from.x;
    const x1 = to.x + to.w;
    const ex = x1 + stub;
    const d = Math.min(180, Math.max(36, (x0 - ex) * 0.5, Math.abs(ey - sy) * 0.16));
    return { start: [x0, sy], d: `M${x0} ${sy}C${x0 - d} ${sy} ${ex + d} ${ey} ${ex} ${ey}L${x1} ${ey}` };
  }

  const x0 = from.x + from.w;
  const x1 = to.x + to.w;
  const ex = x1 + stub;
  const bend = Math.max(x0, ex) + 28;
  return { start: [x0, sy], d: `M${x0} ${sy}C${bend} ${sy} ${bend} ${ey} ${ex} ${ey}L${x1} ${ey}` };
}

function SortableTreeCard({
  id,
  disabled,
  className,
  onMouseEnter,
  onMouseLeave,
  onClick,
  onDoubleClick,
  children,
}: {
  id: string;
  disabled: boolean;
  className: string;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onClick: (event: MouseEvent) => void;
  onDoubleClick: (event: MouseEvent) => void;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition: transition ?? "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
  };
  return (
    <button
      ref={setNodeRef}
      style={style}
      type="button"
      data-tree-key={id}
      className={isDragging ? `${className} dragging-slot` : className}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      {...attributes}
      {...listeners}
    >
      {children}
    </button>
  );
}

function TreeGroupSection({
  group,
  edges,
  flowPages,
  startId,
  activeKey,
  liveCardKey,
  selectedSectionId = null,
  thumbs,
  fixedSizes,
  htmls,
  cardW,
  liveHtml = false,
  onSelect,
  onSelectSection,
  onOpen,
  onStyle,
  onReorderPage,
  pageNotes,
  onOpenNote,
  renderGroupActions,
}: {
  group: PageGroup;
  edges: FlowEdge[];
  flowPages: FlowPage[];
  startId?: string;
  activeKey: string | null;
  liveCardKey?: string | null;
  selectedSectionId?: string | null;
  thumbs?: Record<string, Thumb>;
  fixedSizes: Record<string, { width: number; height: number }>;
  htmls: Record<string, string>;
  cardW?: number;
  liveHtml?: boolean;
  onSelect: (key: string) => void;
  onSelectSection?: (sectionId: string) => void;
  onOpen?: (key: string) => void;
  onStyle?: (group: PageGroup) => void;
  onReorderPage?: (groupId: string, fromKey: string, toKey: string) => void;
  pageNotes?: Record<string, { text: string; updatedAt: string }>;
  onOpenNote?: (key: string, anchorEl: HTMLElement) => void;
  renderGroupActions?: (group: PageGroup) => ReactNode;
}) {
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const [spacePan, setSpacePan] = useState(false);
  const [activeDragKey, setActiveDragKey] = useState<string | null>(null);
  const dndSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const boardRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const panRef = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const didCenterRef = useRef(false);

  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false;
      const tag = target.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (target as HTMLElement).isContentEditable;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || isTyping(event.target)) return;
      event.preventDefault();
      setSpacePan(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpacePan(false);
    };
    const onBlur = () => setSpacePan(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // Allow smooth 2D MacBook trackpad pan (horizontal + vertical together) without WebKit scroll-axis latching.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      if (el.scrollWidth <= el.clientWidth || event.deltaX === 0) return;
      event.preventDefault();
      el.scrollLeft += event.deltaX;
      const fullpage = el.closest<HTMLElement>(".ws-fullpage");
      if (fullpage && event.deltaY !== 0) fullpage.scrollTop += event.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const layoutOf = useMemo(() => new Map(flowPages.map((page) => [page.key, page.layout])), [flowPages]);
  const { rootKey, columns, groupEdges } = useMemo(
    () => buildGroupColumns(group.items, edges, startId),
    [group.items, edges, startId],
  );

  useLayoutEffect(() => {
    if (didCenterRef.current) return;
    const scroll = scrollRef.current;
    if (!scroll || scroll.scrollWidth <= scroll.clientWidth) return;
    didCenterRef.current = true;
    scroll.scrollLeft = Math.max(0, (scroll.scrollWidth - scroll.clientWidth) / 2);
  }, [columns]);

  const focusKey = hoverKey ?? (group.items.some((item) => item.key === activeKey) ? activeKey : null);
  const connectedKeys = useMemo(() => {
    if (!focusKey) return null;
    const set = new Set<string>([focusKey]);
    for (const edge of groupEdges) {
      if (edge.from === focusKey) set.add(edge.to);
    }
    return set;
  }, [focusKey, groupEdges]);

  useLayoutEffect(() => {
    const draw = () => {
      const board = boardRef.current;
      const svg = svgRef.current;
      if (!board || !svg) return;
      const w = board.scrollWidth;
      const h = board.scrollHeight;
      svg.setAttribute("width", String(w));
      svg.setAttribute("height", String(h));
      svg.setAttribute("viewBox", `0 0 ${w} ${h}`);

      const br = board.getBoundingClientRect();
      const boxes = new Map<string, Box>();
      const thumbBoxes = new Map<string, Box>();
      board.querySelectorAll<HTMLElement>("[data-tree-key]").forEach((el) => {
        const key = el.dataset.treeKey;
        if (!key) return;
        const r = el.getBoundingClientRect();
        boxes.set(key, {
          x: r.left - br.left,
          y: r.top - br.top,
          w: r.width,
          h: r.height,
        });
        const thumbEl = el.querySelector<HTMLElement>(".ws-page-thumb");
        if (thumbEl) {
          const tr = thumbEl.getBoundingClientRect();
          thumbBoxes.set(key, {
            x: tr.left - br.left,
            y: tr.top - br.top,
            w: tr.width,
            h: tr.height,
          });
        }
      });

      const pageByKey = new Map(flowPages.map((p) => [p.key, p]));
      const incomingCount = new Map<string, number>();

      const defs = `<defs>
        <marker id="wt-head-${group.id}" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M2 1.5L7.5 5L2 8.5" fill="none" stroke="${ACCENT}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>
        <marker id="wt-head-dim-${group.id}" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M2 1.5L7.5 5L2 8.5" fill="none" stroke="${ACCENT}" stroke-opacity="0.45" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>
      </defs>`;

      const faint: string[] = [];
      const strong: string[] = [];

      for (const edge of groupEdges) {
        const isFocused = focusKey !== null && edge.from === focusKey;
        if (edge.nav && !isFocused) continue;
        // When a card is focused, hide unrelated background arrows completely so the flow stays clean.
        if (focusKey !== null && !isFocused) continue;
        const from = boxes.get(edge.from);
        const to = boxes.get(edge.to);
        if (!from || !to) continue;

        const fromThumb = thumbBoxes.get(edge.from) ?? from;
        const toThumb = thumbBoxes.get(edge.to) ?? to;
        const fromPage = pageByKey.get(edge.from);

        let sy = fromThumb.y + Math.min(fromThumb.h * 0.42, 72);
        let spotRectSvg = "";
        if (fromPage && fromPage.width > 0 && fromPage.height > 0) {
          const normY = (edge.spot.y + edge.spot.height / 2 - fromPage.y) / fromPage.height;
          sy = Math.min(Math.max(fromThumb.y + normY * fromThumb.h, fromThumb.y + 6), fromThumb.y + fromThumb.h - 6);
          if (isFocused) {
            const sx = fromThumb.x + ((edge.spot.x - fromPage.x) / fromPage.width) * fromThumb.w;
            const syBox = fromThumb.y + ((edge.spot.y - fromPage.y) / fromPage.height) * fromThumb.h;
            const sw = Math.max(4, (edge.spot.width / fromPage.width) * fromThumb.w);
            const sh = Math.max(4, (edge.spot.height / fromPage.height) * fromThumb.h);
            spotRectSvg = `<rect x="${sx - 2}" y="${syBox - 2}" width="${sw + 4}" height="${sh + 4}" rx="4" fill="${ACCENT}" fill-opacity="0.08" stroke="${ACCENT}" stroke-width="1.25" stroke-dasharray="3 2"/>`;
          }
        }

        const inIdx = incomingCount.get(edge.to) ?? 0;
        incomingCount.set(edge.to, inIdx + 1);
        const ey = Math.min(toThumb.y + 18 + inIdx * 10, toThumb.y + toThumb.h - 10);

        const { d, start } = edgePath(from, to, sy, ey);
        if (isFocused) {
          const strokeOpacity = edge.nav ? 0.55 : 1;
          const strokeWidth = edge.nav ? 1.5 : 1.75;
          const dash = edge.nav ? ` stroke-dasharray="4 3"` : "";
          const marker = edge.nav ? `wt-head-dim-${group.id}` : `wt-head-${group.id}`;
          strong.push(
            `${spotRectSvg}<path d="${d}" fill="none" stroke="${ACCENT}" stroke-opacity="${strokeOpacity}" stroke-width="${strokeWidth}"${dash} stroke-linecap="round" marker-end="url(#${marker})"/>` +
              `<circle cx="${start[0]}" cy="${start[1]}" r="3.5" fill="#ffffff" stroke="${ACCENT}" stroke-opacity="${strokeOpacity}" stroke-width="1.75"/>`,
          );
        } else {
          faint.push(
            `<path d="${d}" fill="none" stroke="${ACCENT}" stroke-opacity="0.4" stroke-width="1.5" stroke-linecap="round" marker-end="url(#wt-head-dim-${group.id})"/>` +
              `<circle cx="${start[0]}" cy="${start[1]}" r="3" fill="#ffffff" stroke="${ACCENT}" stroke-opacity="0.4" stroke-width="1.5"/>`,
          );
        }
      }

      svg.innerHTML = defs + faint.join("") + strong.join("");
    };

    draw();
    const board = boardRef.current;
    if (!board) return;
    const observer = new ResizeObserver(draw);
    observer.observe(board);
    return () => observer.disconnect();
  }, [columns, groupEdges, focusKey, group.id, flowPages]);

  return (
    <section
      className={group.id === selectedSectionId ? "ws-pages-group selected" : "ws-pages-group"}
      onClick={(event) => {
        event.stopPropagation();
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        if (group.id !== "other") onSelectSection?.(group.id);
      }}
    >
      {group.name && (
        <div className="ws-pages-group-head">
          <span className="ws-pages-group-title">{group.name}</span>
          <span className="ws-pages-group-count">{group.items.length}</span>
          {renderGroupActions ? (
            renderGroupActions(group)
          ) : (
            onStyle && (
              <button
                type="button"
                className="ws-group-style-btn"
                onClick={() => onStyle(group)}
              >
                <Icon name="sliders" size={11} />
                <span>Style</span>
              </button>
            )
          )}
        </div>
      )}
      <div
        ref={scrollRef}
        className={panning ? "ws-tree-scroll panning" : spacePan ? "ws-tree-scroll space-pan" : "ws-tree-scroll"}
        onPointerDown={(event) => {
          const isMiddle = event.button === 1;
          // Select by default: a left drag pans only while Space is held, like Figma.
          if (!isMiddle && (event.button !== 0 || !spacePan)) return;
          const el = scrollRef.current;
          if (!el) return;
          if (isMiddle) event.preventDefault();
          const fullpage = el.closest<HTMLElement>(".ws-fullpage");
          panRef.current = {
            x: event.clientX,
            y: event.clientY,
            left: el.scrollLeft,
            top: fullpage?.scrollTop ?? 0,
            moved: false,
          };
          el.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const pan = panRef.current;
          const el = scrollRef.current;
          if (!pan || !el) return;
          const dx = event.clientX - pan.x;
          const dy = event.clientY - pan.y;
          if (!pan.moved && Math.hypot(dx, dy) > 3) {
            pan.moved = true;
            setPanning(true);
          }
          if (!pan.moved) return;
          el.scrollLeft = pan.left - dx;
          const fullpage = el.closest<HTMLElement>(".ws-fullpage");
          if (fullpage) fullpage.scrollTop = pan.top - dy;
        }}
        onPointerUp={(event) => {
          const pan = panRef.current;
          panRef.current = null;
          setPanning(false);
          if (pan?.moved) suppressClickRef.current = true;
          const el = scrollRef.current;
          if (el?.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          panRef.current = null;
          setPanning(false);
        }}
      >
        <DndContext
          sensors={dndSensors}
          collisionDetection={closestCenter}
          onDragStart={(event: DragStartEvent) => setActiveDragKey(String(event.active.id))}
          onDragEnd={(event: DragEndEvent) => {
            const { active: dragActive, over } = event;
            setActiveDragKey(null);
            if (!over || dragActive.id === over.id) return;
            onReorderPage?.(group.id, String(dragActive.id), String(over.id));
          }}
          onDragCancel={() => setActiveDragKey(null)}
        >
          <div ref={boardRef} className="ws-tree-board">
            <svg ref={svgRef} className="ws-tree-svg" aria-hidden="true" />
            {columns.map((col, colIdx) => (
              <SortableContext key={colIdx} items={col.map((item) => item.key)} strategy={verticalListSortingStrategy}>
                <div className="ws-tree-col">
                  {col.map((item) => {
                    const isSelected = item.key === activeKey;
                    const isDimmed = connectedKeys !== null && !connectedKeys.has(item.key);
                    const thumb = thumbs?.[item.key];
                    const fixed = fixedSizes[item.key];
                    const dev = deviceFromHtml(item.page ? htmls[item.page] : undefined);
                    const w = Math.round(fixed?.width ?? thumb?.width ?? dev?.width ?? item.width);
                    const h = Math.round(fixed?.height ?? thumb?.height ?? item.height);
                    const label = (item.page ?? item.key).replace(/\.html?$/i, "");
                    const isRoot = item.key === rootKey && group.items.length > 1;
                    return (
                      <SortableTreeCard
                        key={item.key}
                        id={item.key}
                        disabled={spacePan || !onReorderPage}
                        className={[
                          "ws-page-card",
                          "ws-tree-card",
                          isSelected ? "active" : "",
                          isDimmed ? "dimmed" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        onMouseEnter={() => setHoverKey(item.key)}
                        onMouseLeave={() => setHoverKey((cur) => (cur === item.key ? null : cur))}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(item.key);
                        }}
                        onDoubleClick={(event) => {
                          event.stopPropagation();
                          onOpen?.(item.key);
                        }}
                      >
                        {isRoot && (
                          <span className="ws-tree-start">
                            <Icon name="play" size={10} />
                            <span>Start</span>
                          </span>
                        )}
                        {onOpenNote && (
                          <span
                            role="button"
                            tabIndex={0}
                            className={pageNotes?.[item.key]?.text?.trim() ? "ws-page-note-btn has-note" : "ws-page-note-btn"}
                            title={pageNotes?.[item.key]?.text?.trim() || "Tambah catatan halaman"}
                            aria-label="Page note"
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpenNote(item.key, event.currentTarget);
                            }}
                          >
                            <Icon name="edit" size={11} />
                          </span>
                        )}
                        <PageCardThumb
                          html={item.page ? htmls[item.page] : undefined}
                          thumb={thumb}
                          width={w}
                          height={h}
                          cardW={cardW}
                          liveHtml={liveHtml}
                          interactive={item.key === liveCardKey}
                        />
                        <span className="ws-page-card-foot">
                          <span className="ws-page-card-name">{label}</span>
                          <PageCardSize width={w} height={h} issues={layoutOf.get(item.key)} />
                        </span>
                      </SortableTreeCard>
                    );
                  })}
                </div>
              </SortableContext>
            ))}
          </div>
          <DragOverlay dropAnimation={{ duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }}>
            {activeDragKey
              ? (() => {
                  const item = group.items.find((i) => i.key === activeDragKey);
                  if (!item) return null;
                  const thumb = thumbs?.[item.key];
                  const fixed = fixedSizes[item.key];
                  const dev = deviceFromHtml(item.page ? htmls[item.page] : undefined);
                  const w = Math.round(fixed?.width ?? thumb?.width ?? dev?.width ?? item.width);
                  const h = Math.round(fixed?.height ?? thumb?.height ?? item.height);
                  const label = (item.page ?? item.key).replace(/\.html?$/i, "");
                  return (
                    <div
                      className="ws-page-card ws-tree-card drag-ghost"
                      style={{ "--ws-card-w": `${cardW ?? 320}px` } as CSSProperties}
                    >
                      <PageCardThumb
                        html={item.page ? htmls[item.page] : undefined}
                        thumb={thumb}
                        width={w}
                        height={h}
                        cardW={cardW}
                        liveHtml={liveHtml}
                        interactive={false}
                      />
                      <span className="ws-page-card-foot">
                        <span className="ws-page-card-name">{label}</span>
                        <span className="ws-page-card-size">{`${w}×${h}`}</span>
                      </span>
                    </div>
                  );
                })()
              : null}
          </DragOverlay>
        </DndContext>
      </div>
    </section>
  );
}

export function PagesFlowTree({ groups, edges, flowPages = [], flowStarts, activeKey, liveCardKey, selectedSectionId = null, thumbs, fixedSizes, htmls, cardW, liveHtml = false, onSelect, onSelectSection, onOpen, onStyle, onReorderPage, pageNotes, onOpenNote, renderGroupActions }: PagesFlowTreeProps) {
  return (
    <div className="ws-pages-groups" role="listbox" aria-label="Prototype flow tree">
      {groups.map((group) => (
        <TreeGroupSection
          key={group.id}
          group={group}
          edges={edges}
          flowPages={flowPages}
          startId={flowStarts?.[group.id]}
          activeKey={activeKey}
          liveCardKey={liveCardKey}
          selectedSectionId={selectedSectionId}
          thumbs={thumbs}
          fixedSizes={fixedSizes}
          htmls={htmls}
          cardW={cardW}
          liveHtml={liveHtml}
          onSelect={onSelect}
          onSelectSection={onSelectSection}
          onOpen={onOpen}
          onStyle={onStyle}
          onReorderPage={onReorderPage}
          pageNotes={pageNotes}
          onOpenNote={onOpenNote}
          renderGroupActions={renderGroupActions}
        />
      ))}
    </div>
  );
}
