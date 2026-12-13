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
  if (pages.length === 0) return null;
  const byKey = new Map(pages.map((page) => [page.key, page]));
  const groups = (sections ?? [])
    .map((section) => ({ id: section.id, name: section.name, items: section.pages.flatMap((key) => byKey.get(key) ?? []) }))
    .filter((group) => group.items.length > 0);
  if (groups.length === 0) groups.push({ id: "all", name: "", items: pages });
  return (
    <nav className={row ? "page-rail row" : "page-rail"} aria-label="Pages">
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
}
