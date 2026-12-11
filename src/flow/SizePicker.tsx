import { useState } from "react";
import { Icon } from "../icons";
import { presetOfSize, SIZE_GROUPS, SIZE_PRESETS, type SizeGroup, type SizePreset } from "./presets";

export interface PickedSize {
  id?: string;
  name: string;
  width: number;
  height: number;
}

interface SizePickerProps {
  onPick: (size: PickedSize) => void;
  /** The size the page has now, if there is one: its tile is marked. */
  current?: { width: number; height: number };
  /** Desktop, tablet and mobile at the top (for a page that is an app or a site). */
  devices?: boolean;
}

const DEVICES: PickedSize[] = [
  { name: "Desktop", width: 1440, height: 900 },
  { name: "Tablet", width: 834, height: 1194 },
  { name: "Mobile", width: 440, height: 956 },
];

/** The shape of a size, drawn: a rectangle with its proportions, as tall or as wide as the glyph box allows. */
export function AspectGlyph({ width, height }: { width: number; height: number }) {
  const box = 30;
  const ratio = width / height;
  const w = ratio >= 1 ? box : Math.max(6, box * ratio);
  const h = ratio >= 1 ? Math.max(6, box / ratio) : box;
  return (
    <span className="sz-glyph" aria-hidden="true">
      <span style={{ width: w, height: h }} />
    </span>
  );
}

/** The mark of a platform, as a small round badge in its colour. Drawn by hand and simplified, not the official artwork. */
export function PlatformBadge({ group }: { group: SizeGroup | "devices" }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", "aria-hidden": true } as const;
  switch (group) {
    case "instagram":
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="sz-ig" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="#f9a03c" />
              <stop offset="0.5" stopColor="#e1306c" />
              <stop offset="1" stopColor="#7a3cc4" />
            </linearGradient>
          </defs>
          <circle cx="12" cy="12" r="12" fill="url(#sz-ig)" />
          <rect x="6.5" y="6.5" width="11" height="11" rx="3.2" fill="none" stroke="#fff" strokeWidth="1.6" />
          <circle cx="12" cy="12" r="2.6" fill="none" stroke="#fff" strokeWidth="1.6" />
          <circle cx="15.4" cy="8.6" r="0.9" fill="#fff" />
        </svg>
      );
    case "tiktok":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="12" fill="#0b0b0f" />
          <path d="M13 6.5v7.2a2.3 2.3 0 1 1-2.3-2.3M13 6.5c.3 1.7 1.4 2.8 3.2 3" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "youtube":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="12" fill="#ff2d1f" />
          <path d="M10 8.6l5 3.4-5 3.4z" fill="#fff" />
        </svg>
      );
    case "linkedin":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="12" fill="#0a66c2" />
          <path d="M8.2 10.4v5.4M8.2 7.9v.1M11.2 15.8v-5.4M11.2 12.6c0-1.5 1-2.3 2.2-2.3s1.9.8 1.9 2.2v3.3" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case "x":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="12" fill="#0b0b0f" />
          <path d="M7.5 7.5l9 9M16.5 7.5l-9 9" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "facebook":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="12" fill="#1877f2" />
          <path d="M13.4 18.5v-5.6h1.9l.3-2.2h-2.2V9.4c0-.7.2-1.1 1.1-1.1h1.2V6.4c-.2 0-.9-.1-1.7-.1-1.7 0-2.8 1-2.8 2.9v1.5H9.3v2.2h1.9v5.6z" fill="#fff" />
        </svg>
      );
    case "pinterest":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="12" fill="#e60023" />
          <path d="M12.4 6.4c-2.7 0-4.2 1.8-4.2 3.8 0 .9.4 1.7 1.1 2 .1 0 .2 0 .3-.2l.2-.7c0-.2 0-.3-.1-.4-.2-.3-.4-.7-.4-1.2 0-1.5 1.1-2.7 2.9-2.7 1.5 0 2.4.9 2.4 2.3 0 1.8-.8 3.3-2 3.3-.7 0-1.1-.5-1-1.2.2-.8.5-1.6.5-2.2 0-.5-.3-.9-.8-.9-.7 0-1.2.7-1.2 1.7 0 .6.2 1 .2 1l-.8 3.3c-.2.9 0 2.3 0 2.4 0 .1.1.1.2 0 .1-.1 1-1.4 1.3-2.4l.5-1.9c.3.5 1 .9 1.8.9 2.4 0 4-2.2 4-5 0-2.1-1.8-3.9-4.4-3.9z" fill="#fff" />
        </svg>
      );
    case "standard":
      return <Icon name="layout" size={16} />;
    case "presentation":
      return <Icon name="slides" size={16} />;
    case "document":
      return <Icon name="file" size={16} />;
    case "ads":
      return <Icon name="image" size={16} />;
    default:
      return <Icon name="monitor" size={16} />;
  }
}

/**
 * Every size to start a page from, as a grid of tiles: the shape of the size drawn, its name, its ratio (or its numbers when it has
 * no ratio worth saying). Grouped by where the design goes, each group with the mark of the platform, and a row at the top to
 * type any size.
 */
export function SizePicker({ onPick, current, devices = true }: SizePickerProps) {
  const [w, setW] = useState("");
  const [h, setH] = useState("");
  const width = Number(w);
  const height = Number(h);
  const valid = Number.isFinite(width) && Number.isFinite(height) && width >= 16 && height >= 16 && width <= 8000 && height <= 8000;
  const submit = () => {
    if (valid) onPick({ name: "Custom", width: Math.round(width), height: Math.round(height) });
  };

  // Sizes that are the same numbers under two names (a slide and a video) mark only the first one.
  const currentId = current ? presetOfSize(current.width, current.height)?.id : undefined;
  const tile = (key: string, pick: PickedSize, name: string, note: string) => {
    const on =
      current !== undefined && current.width === pick.width && current.height === pick.height && (currentId === undefined || pick.id === undefined || pick.id === currentId);
    return (
      <button key={key} type="button" role="menuitem" className={on ? "sz-tile on" : "sz-tile"} onClick={() => onPick(pick)} title={`${name} · ${pick.width}×${pick.height}`}>
        <AspectGlyph width={pick.width} height={pick.height} />
        <span className="sz-name">{name}</span>
        <span className="sz-note">{note}</span>
      </button>
    );
  };

  const group = (id: SizeGroup | "devices", label: string, tiles: React.ReactNode) => (
    <section key={id} className="sz-group">
      <header className="sz-head">
        <PlatformBadge group={id} />
        <span>{label}</span>
      </header>
      <div className="sz-grid">{tiles}</div>
    </section>
  );

  const groups: { rows: number; node: React.ReactNode }[] = [];
  if (devices) {
    groups.push({ rows: 1, node: group("devices", "Devices", DEVICES.map((device) => tile(device.name, device, device.name, `${device.width}×${device.height}`))) });
  }
  for (const entry of SIZE_GROUPS) {
    const items: SizePreset[] = SIZE_PRESETS.filter((preset) => preset.group === entry.id && preset.listed !== false);
    if (items.length === 0) continue;
    groups.push({
      rows: Math.ceil(items.length / 3),
      node: group(
        entry.id,
        entry.label,
        items.map((preset) =>
          tile(
            preset.id,
            { id: preset.id, name: preset.label, width: preset.width, height: preset.height },
            preset.label,
            // A tile named by its ratio says its size instead of saying the ratio twice.
            preset.ratio && preset.ratio !== preset.label ? preset.ratio : `${preset.width}×${preset.height}`,
          ),
        ),
      ),
    });
  }
  // Two columns in reading order: cut where the two come out nearest to the same height (a group's head counts as a row too).
  const heights = groups.map((entry) => entry.rows + 0.6);
  const total = heights.reduce((sum, value) => sum + value, 0);
  let cut = 0;
  let acc = 0;
  for (let i = 0; i < groups.length; i++) {
    if (Math.abs(acc + heights[i] - total / 2) <= Math.abs(acc - total / 2)) {
      acc += heights[i];
      cut = i + 1;
    } else break;
  }
  const left = groups.slice(0, cut).map((entry) => entry.node);
  const right = groups.slice(cut).map((entry) => entry.node);

  return (
    <div className="sz-picker" role="menu" aria-label="Sizes" onPointerDown={(event) => event.stopPropagation()}>
      <form
        className="sz-custom"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Icon name="frame" size={16} />
        <span>Custom size</span>
        <input aria-label="Width" inputMode="numeric" placeholder="W" value={w} onChange={(event) => setW(event.target.value.replace(/\D/g, ""))} />
        <b>×</b>
        <input aria-label="Height" inputMode="numeric" placeholder="H" value={h} onChange={(event) => setH(event.target.value.replace(/\D/g, ""))} />
        <button type="submit" disabled={!valid} aria-label="Use this size">
          <Icon name="check" size={14} />
        </button>
      </form>
      <div className="sz-cols">
        {[left, right].map((column, index) => (
          <div key={index} className="sz-col">
            {column}
          </div>
        ))}
      </div>
    </div>
  );
}
