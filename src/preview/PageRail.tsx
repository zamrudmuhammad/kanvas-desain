import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../icons";
import type { Thumb } from "./pageThumbs";

interface RailPage {
  key: string;
  page?: string;
}

interface RailSection {
  id: string;
  name: string;
  pages: string[];
}

interface PageRailProps {
  pages: RailPage[];
  /** The designs the pages belong to: the rail shows them one under another, each with its name. */
  sections?: RailSection[];
  activeKey: string | null;
  thumbs: Record<string, Thumb>;
  onSelect: (key: string) => void;
  /** A single row under the canvas (Design mode), instead of a column down its edge. */
  row?: boolean;
}

/**
 * The pages of the project down the right edge, each as the picture of the page itself. There is no panel behind them: the
 * thumbnails sit straight on the canvas, with only a hairline and a soft shadow to set them off.
 */
export function PageRail({ pages, sections, activeKey, thumbs, onSelect, row = false }: PageRailProps) {
  // In a row: which ends have more pages beyond them (the arrows show only then), measured as the row scrolls and resizes.
  const nav = useRef<HTMLElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = nav.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);
  useEffect(() => {
    const el = nav.current;
    if (!row || !el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [row, measure, pages.length, sections]);
  const step = (direction: -1 | 1) => nav.current?.scrollBy({ left: direction * (nav.current.clientWidth * 0.8), behavior: "smooth" });

  if (pages.length === 0) return null;
  const byKey = new Map(pages.map((page) => [page.key, page]));
  const groups = (sections ?? [])
    .map((section) => ({ id: section.id, name: section.name, items: section.pages.flatMap((key) => byKey.get(key) ?? []) }))
    .filter((group) => group.items.length > 0);
  if (groups.length === 0) groups.push({ id: "all", name: "", items: pages });
  const rail = (
    <nav ref={nav} className={row ? "page-rail row" : "page-rail"} aria-label="Pages" onScroll={row ? measure : undefined}>
      {groups.map((group) => (
        <div key={group.id} className="pr-group">
          {group.name && groups.length > 1 && <span className="pr-section">{group.name}</span>}
          <div className="pr-row">
          {group.items.map((item) => {
        const thumb = thumbs[item.key];
        const name = item.page ?? "";
        return (
          <button
            key={item.key}
            type="button"
            className={item.key === activeKey ? "pr-item on" : "pr-item"}
            style={row ? { width: slotOf(thumb) } : undefined}
            aria-current={item.key === activeKey ? "page" : undefined}
            title={name}
            onClick={() => onSelect(item.key)}
          >
            <span className="pr-thumb" style={{ aspectRatio: thumb ? `${thumb.width} / ${Math.min(thumb.height, thumb.width * 1.25)}` : "4 / 5" }}>
              {thumb && <img src={thumb.url} alt="" draggable={false} />}
            </span>
            <span className="pr-name">{name.replace(/\.html?$/i, "")}</span>
          </button>
        );
      })}
          </div>
        </div>
      ))}
    </nav>
  );
  if (!row) return rail;
  return (
    <div className="page-rail-wrap">
      {edges.left && (
        <button type="button" className="pr-arrow left" aria-label="Scroll pages left" onClick={() => step(-1)}>
          <Icon name="chevronLeft" size={14} />
        </button>
      )}
      {rail}
      {edges.right && (
        <button type="button" className="pr-arrow right" aria-label="Scroll pages right" onClick={() => step(1)}>
          <span className="pr-flip">
            <Icon name="chevronLeft" size={14} />
          </span>
        </button>
      )}
    </div>
  );
}

/** A page's slot in the row: its picture's proportions at the row's height, never narrower than a name needs or wider than a slide. */
function slotOf(thumb: Thumb | undefined) {
  const ratio = thumb ? thumb.width / Math.min(thumb.height, thumb.width * 1.25) : 0.8;
  return Math.round(Math.min(150, Math.max(96, 104 * ratio)));
}
