import type { Thumb } from "./pageThumbs";

interface RailPage {
  key: string;
  page?: string;
}

interface PageRailProps {
  pages: RailPage[];
  activeKey: string | null;
  thumbs: Record<string, Thumb>;
  onSelect: (key: string) => void;
}

/**
 * The pages of the project down the right edge, each as the picture of the page itself. There is no panel behind them: the
 * thumbnails sit straight on the canvas, with only a hairline and a soft shadow to set them off.
 */
export function PageRail({ pages, activeKey, thumbs, onSelect }: PageRailProps) {
  if (pages.length === 0) return null;
  return (
    <nav className="page-rail" aria-label="Halaman">
      {pages.map((item) => {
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
            <span className="pr-thumb" style={{ aspectRatio: thumb ? `${thumb.width} / ${Math.min(thumb.height, thumb.width * 2.6)}` : "3 / 4" }}>
              {thumb && <img src={thumb.url} alt="" draggable={false} />}
            </span>
            <span className="pr-name">{name.replace(/\.html?$/i, "")}</span>
          </button>
        );
      })}
    </nav>
  );
}
