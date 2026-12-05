import { useRef, useState, type KeyboardEvent } from "react";
import { useDismiss } from "../chat/useDismiss";
import { Icon } from "../icons";
import type { PlacedFrame } from "./frames";

export interface PageEntry {
  item: PlacedFrame;
  html: string | undefined;
}

interface PageDockProps {
  entries: PageEntry[];
  activeKey: string | null;
  leftInset: number;
  onSelect: (key: string) => void;
  onAddBlank: () => void;
  onAddUrl: () => void;
}

const THUMB_WIDTH = 120;
const THUMB_MAX_HEIGHT = 140;

function hostOf(url: string): string {
  if (url === "") return "URL belum diisi";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Page strip under the canvas, as in Canva: one thumbnail per page in order, the active one
 * outlined, and a + for new pages. Choosing a thumbnail moves the canvas to that page.
 */
export function PageDock({ entries, activeKey, leftInset, onSelect, onAddBlank, onAddUrl }: PageDockProps) {
  const [menu, setMenu] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(menu, root, () => setMenu(false));
  const index = entries.findIndex((entry) => entry.item.key === activeKey);

  return (
    <div className="page-dock" ref={root} style={{ left: leftInset }}>
      <div className="page-strip" role="list" aria-label="Halaman">
        {entries.map((entry, position) => (
          <PageThumb
            key={entry.item.key}
            entry={entry}
            number={position + 1}
            active={entry.item.key === activeKey}
            onSelect={onSelect}
          />
        ))}
        <div className="page-add">
          <button
            type="button"
            className="page-add-btn"
            aria-label="Tambah halaman"
            aria-expanded={menu}
            onClick={() => setMenu((value) => !value)}
          >
            <Icon name="plus" size={18} />
          </button>
          {menu && (
            <div className="page-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  onAddBlank();
                }}
              >
                Halaman kosong
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  onAddUrl();
                }}
              >
                URL live
              </button>
            </div>
          )}
        </div>
      </div>
      <span className="page-count">
        {entries.length === 0 ? "0/0" : `${Math.max(index, 0) + 1}/${entries.length}`}
      </span>
    </div>
  );
}

interface PageThumbProps {
  entry: PageEntry;
  number: number;
  active: boolean;
  onSelect: (key: string) => void;
}

function PageThumb({ entry, number, active, onSelect }: PageThumbProps) {
  const { item, html } = entry;
  const scale = THUMB_WIDTH / item.width;
  const height = Math.min(THUMB_MAX_HEIGHT, Math.round(item.height * scale));
  const choose = () => onSelect(item.key);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose();
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      className="page-thumb"
      aria-current={active ? "true" : undefined}
      aria-label={`Halaman ${number}`}
      onClick={choose}
      onKeyDown={onKeyDown}
    >
      <span className="thumb-box" style={{ width: THUMB_WIDTH, height }}>
        {item.kind === "design" && html !== undefined ? (
          <iframe
            title={`Miniatur ${item.page ?? number}`}
            srcDoc={html}
            sandbox="allow-scripts"
            tabIndex={-1}
            className="thumb-frame"
            style={{ width: item.width, height: item.height, transform: `scale(${scale})` }}
          />
        ) : (
          <span className="thumb-url">
            <Icon name="monitor" size={18} />
            <span>{item.kind === "url" ? hostOf(item.url?.url ?? "") : ""}</span>
          </span>
        )}
      </span>
      <span className="thumb-num">{number}</span>
    </div>
  );
}
