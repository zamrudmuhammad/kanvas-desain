import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "../chat/useDismiss";
import { SizePicker, type PickedSize } from "../flow/SizePicker";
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
  onAdd?: (size: PickedSize) => void;
}

/**
 * The pages of the project down the right edge, each as the picture of the page itself. There is no panel behind them: the
 * thumbnails sit straight on the window, with only a hairline and a soft shadow to set them off.
 */
export function PageRail({ pages, sections, activeKey, thumbs, onSelect, onAdd }: PageRailProps) {
  const [pickerPos, setPickerPos] = useState<{ top: number; right: number } | null>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  useDismiss(pickerPos !== null, popRef, () => setPickerPos(null), addBtnRef);

  if (pages.length === 0 && !onAdd) return null;
  const byKey = new Map(pages.map((page) => [page.key, page]));
  const groups = (sections ?? [])
    .map((section) => ({ id: section.id, name: section.name, items: section.pages.flatMap((key) => byKey.get(key) ?? []) }))
    .filter((group) => group.items.length > 0);
  if (groups.length === 0 && pages.length > 0) groups.push({ id: "all", name: "", items: pages });

  const togglePicker = () => {
    if (pickerPos) {
      setPickerPos(null);
      return;
    }
    const rect = addBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPickerPos({
      top: Math.max(12, Math.min(rect.top, window.innerHeight - 660)),
      right: Math.max(12, window.innerWidth - rect.left + 10),
    });
  };

  return (
    <nav className="page-rail" aria-label="Pages">
      {onAdd && (
        <button
          ref={addBtnRef}
          type="button"
          className={pickerPos ? "pr-add on" : "pr-add"}
          title="New HTML frame"
          aria-expanded={pickerPos !== null}
          onClick={togglePicker}
        >
          <Icon name="plus" size={16} />
          <span>New frame</span>
        </button>
      )}
      {groups.map((group) => (
        <div key={group.id} className="pr-group">
          {group.name && groups.length > 1 && <span className="pr-section">{group.name}</span>}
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
      ))}
      {pickerPos &&
        onAdd &&
        createPortal(
          <div
            ref={popRef}
            className="pr-size-pop sz-pop"
            style={{ top: pickerPos.top, right: pickerPos.right }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <SizePicker
              onPick={(size) => {
                setPickerPos(null);
                onAdd(size);
              }}
            />
          </div>,
          document.body,
        )}
    </nav>
  );
}
