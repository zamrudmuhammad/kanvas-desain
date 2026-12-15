import { useState } from "react";
import { Icon } from "../icons";
import { SIZE_PRESETS, type SizeGroup } from "../flow/presets";
import { PlatformBadge, type PickedSize } from "../flow/SizePicker";
import { useLang } from "../i18n";

type StarterTab = "web" | "mobile" | "social" | "print" | "presentation" | "ads" | "all";
type SizeUnit = "px" | "mm" | "cm" | "in";

const UNIT_TO_PX: Record<SizeUnit, number> = {
  px: 1,
  mm: 96 / 25.4,
  cm: 96 / 2.54,
  in: 96,
};

interface StarterItem {
  key: string;
  pick: PickedSize;
  label: string;
  note: string;
  badge?: SizeGroup | "devices";
  frameKind?: "web" | "mobile" | "print" | "default";
}

const WEB_ITEMS: StarterItem[] = [
  { key: "desktop", pick: { id: "desktop-default", name: "Desktop", width: 1440, height: 900 }, label: "Desktop", note: "1440 × 900 px", frameKind: "web" },
  { key: "desktop-hd", pick: { id: "desktop-hd", name: "Desktop HD", width: 1440, height: 1024 }, label: "Desktop HD", note: "1440 × 1024 px", frameKind: "web" },
  { key: "macbook-air", pick: { id: "macbook-air", name: "MacBook Air", width: 1280, height: 832 }, label: "MacBook Air", note: "1280 × 832 px", frameKind: "web" },
  { key: "macbook-14", pick: { id: "macbook-14", name: "MacBook Pro 14\"", width: 1512, height: 982 }, label: "MacBook Pro 14\"", note: "1512 × 982 px", frameKind: "web" },
  { key: "macbook-16", pick: { id: "macbook-16", name: "MacBook Pro 16\"", width: 1728, height: 1117 }, label: "MacBook Pro 16\"", note: "1728 × 1117 px", frameKind: "web" },
  { key: "web-common", pick: { id: "web-common", name: "Web Common", width: 1366, height: 768 }, label: "Web Common", note: "1366 × 768 px", frameKind: "web" },
  { key: "web-large", pick: { id: "web-large", name: "HD 1080p", width: 1920, height: 1080 }, label: "HD 1080p", note: "1920 × 1080 px", frameKind: "web" },
  ...SIZE_PRESETS.filter((p) => p.group === "standard" && p.listed !== false).map((p) => ({
    key: p.id,
    pick: { id: p.id, name: p.label, width: p.width, height: p.height },
    label: p.label,
    note: `${p.width} × ${p.height} px`,
    frameKind: "default" as const,
  })),
];

const MOBILE_ITEMS: StarterItem[] = [
  { key: "iphone-18-pro-max", pick: { id: "iphone-18-pro-max", name: "iPhone 18 / 17 Pro Max", width: 440, height: 956 }, label: "iPhone 18 / 17 Pro Max", note: "440 × 956 px", frameKind: "mobile" },
  { key: "iphone-18-pro", pick: { id: "iphone-18-pro", name: "iPhone 18 / 17 Pro", width: 402, height: 874 }, label: "iPhone 18 / 17 Pro", note: "402 × 874 px", frameKind: "mobile" },
  { key: "iphone-16", pick: { id: "iphone-16", name: "iPhone 16", width: 393, height: 852 }, label: "iPhone 16", note: "393 × 852 px", frameKind: "mobile" },
  { key: "iphone-16-plus", pick: { id: "iphone-16-plus", name: "iPhone 16 Plus", width: 430, height: 932 }, label: "iPhone 16 Plus", note: "430 × 932 px", frameKind: "mobile" },
  { key: "iphone-se", pick: { id: "iphone-se", name: "iPhone SE", width: 375, height: 667 }, label: "iPhone SE", note: "375 × 667 px", frameKind: "mobile" },
  { key: "android-compact", pick: { id: "android-compact", name: "Android Compact", width: 412, height: 917 }, label: "Android Compact", note: "412 × 917 px", frameKind: "mobile" },
  { key: "android-medium", pick: { id: "android-medium", name: "Android Medium", width: 700, height: 840 }, label: "Android Medium", note: "700 × 840 px", frameKind: "mobile" },
  { key: "ipad-mini", pick: { id: "ipad-mini", name: "iPad mini", width: 744, height: 1133 }, label: "iPad mini", note: "744 × 1133 px", frameKind: "mobile" },
  { key: "ipad-pro-11", pick: { id: "ipad-pro-11", name: "iPad Pro 11\"", width: 834, height: 1194 }, label: "iPad Pro 11\"", note: "834 × 1194 px", frameKind: "mobile" },
  { key: "ipad-pro-13", pick: { id: "ipad-pro-13", name: "iPad Pro 13\"", width: 1032, height: 1376 }, label: "iPad Pro 13\"", note: "1032 × 1376 px", frameKind: "mobile" },
  { key: "android-expanded", pick: { id: "android-expanded", name: "Android Expanded", width: 1280, height: 800 }, label: "Android Expanded", note: "1280 × 800 px", frameKind: "mobile" },
];

const SOCIAL_GROUPS: { id: SizeGroup; label: string }[] = [
  { id: "instagram", label: "Instagram" },
  { id: "tiktok", label: "TikTok" },
  { id: "youtube", label: "YouTube" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "x", label: "X" },
  { id: "facebook", label: "Facebook" },
  { id: "pinterest", label: "Pinterest" },
];

const PRINT_ITEMS: StarterItem[] = SIZE_PRESETS.filter((p) => p.group === "document" && p.listed !== false).map((p) => ({
  key: p.id,
  pick: { id: p.id, name: p.label, width: p.width, height: p.height },
  label: p.label,
  note: `${p.width} × ${p.height} px`,
  frameKind: "print",
}));

const PRESENTATION_ITEMS: StarterItem[] = SIZE_PRESETS.filter((p) => p.group === "presentation").map((p) => ({
  key: p.id,
  pick: { id: p.id, name: p.label, width: p.width, height: p.height },
  label: p.ratio ? `${p.label} ${p.ratio}` : p.label,
  note: `${p.width} × ${p.height} px`,
  badge: p.group,
  frameKind: "default",
}));

const ADS_ITEMS: StarterItem[] = SIZE_PRESETS.filter((p) => p.group === "ads" && p.listed !== false).map((p) => ({
  key: p.id,
  pick: { id: p.id, name: p.label, width: p.width, height: p.height },
  label: p.label,
  note: `${p.width} × ${p.height} px`,
  badge: p.group,
  frameKind: "default",
}));

function FrameGlyph({ width, height, kind = "default" }: { width: number; height: number; kind?: StarterItem["frameKind"] }) {
  const box = 42;
  const ratio = width / height;
  const w = Math.round(ratio >= 1 ? box : Math.max(10, box * ratio));
  const h = Math.round(ratio >= 1 ? Math.max(10, box / ratio) : box);
  return (
    <span className="cs-glyph" aria-hidden="true">
      <span className={`cs-glyph-frame is-${kind}`} style={{ width: w, height: h }} />
    </span>
  );
}

function PresetTile({ item, onPick }: { item: StarterItem; onPick: (size: PickedSize) => void }) {
  return (
    <button
      type="button"
      className="cs-tile"
      onClick={() => onPick(item.pick)}
    >
      <FrameGlyph width={item.pick.width} height={item.pick.height} kind={item.frameKind} />
      <span className="cs-tile-name">{item.label}</span>
      <span className="cs-tile-note">{item.note}</span>
    </button>
  );
}

interface CanvasStarterProps {
  onPick: (size: PickedSize) => void;
}

export function CanvasStarter({ onPick }: CanvasStarterProps) {
  const { tr } = useLang();
  const [tab, setTab] = useState<StarterTab>("all");
  const [w, setW] = useState("");
  const [h, setH] = useState("");
  const [unit, setUnit] = useState<SizeUnit>("px");

  const rawW = Number(w);
  const rawH = Number(h);
  const widthPx = Math.round(rawW * UNIT_TO_PX[unit]);
  const heightPx = Math.round(rawH * UNIT_TO_PX[unit]);
  const valid =
    Number.isFinite(rawW) &&
    Number.isFinite(rawH) &&
    rawW > 0 &&
    rawH > 0 &&
    widthPx >= 16 &&
    heightPx >= 16 &&
    widthPx <= 32000 &&
    heightPx <= 32000;
  const outOfRange =
    Number.isFinite(rawW) &&
    Number.isFinite(rawH) &&
    rawW > 0 &&
    rawH > 0 &&
    !valid;
  const submitCustom = () => {
    if (valid) onPick({ name: "Custom", width: widthPx, height: heightPx });
  };

  const tabs: { id: StarterTab; label: string }[] = [
    { id: "all", label: tr("All", "Semua") },
    { id: "web", label: "Web" },
    { id: "mobile", label: "Mobile" },
    { id: "social", label: "Social" },
    { id: "print", label: "Print" },
    { id: "presentation", label: "Presentation" },
    { id: "ads", label: tr("Digital Ads", "Iklan Digital") },
  ];

  const renderSocialGroups = () =>
    SOCIAL_GROUPS.map((group) => {
      const items = SIZE_PRESETS.filter((p) => p.group === group.id && p.listed !== false);
      if (items.length === 0) return null;
      return (
        <section key={group.id} className="cs-section">
          <header className="cs-section-head">
            <PlatformBadge group={group.id} />
            <span>{group.label}</span>
          </header>
          <div className="cs-grid">
            {items.map((p) => (
              <PresetTile
                key={p.id}
                onPick={onPick}
                item={{
                  key: p.id,
                  pick: { id: p.id, name: p.label, width: p.width, height: p.height },
                  label: p.label,
                  note: p.ratio ? `${p.ratio} · ${p.width}×${p.height}` : `${p.width} × ${p.height} px`,
                }}
              />
            ))}
          </div>
        </section>
      );
    });

  return (
    <div
      className="cs-shell"
      onClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="cs-header">
        <h3 className="cs-title">{tr("Start with a frame on canvas", "Mulai dengan frame di canvas")}</h3>
      </div>

      <div className="cs-tabs" role="tablist" aria-label={tr("Preset categories", "Kategori preset")}>
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? "cs-tab active" : "cs-tab"}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="cs-body">
        {(tab === "web" || tab === "all") && (
          <section className="cs-section">
            <header className="cs-section-head">
              <PlatformBadge group="devices" />
              <span>{tr("Web & Standard Presets", "Preset Web & Standar")}</span>
              <span className="cs-count">({WEB_ITEMS.length})</span>
            </header>
            <div className="cs-grid">
              {WEB_ITEMS.map((item) => (
                <PresetTile key={item.key} item={item} onPick={onPick} />
              ))}
            </div>
          </section>
        )}

        {(tab === "mobile" || tab === "all") && (
          <section className="cs-section">
            <header className="cs-section-head">
              <Icon name="smartphone" size={15} />
              <span>{tr("Mobile & Tablet Presets", "Preset Mobile & Tablet")}</span>
              <span className="cs-count">({MOBILE_ITEMS.length})</span>
            </header>
            <div className="cs-grid">
              {MOBILE_ITEMS.map((item) => (
                <PresetTile key={item.key} item={item} onPick={onPick} />
              ))}
            </div>
          </section>
        )}

        {(tab === "social" || tab === "all") && renderSocialGroups()}

        {(tab === "print" || tab === "all") && (
          <section className="cs-section">
            <header className="cs-section-head">
              <PlatformBadge group="document" />
              <span>{tr("Print & Document Presets", "Preset Cetak & Dokumen")}</span>
              <span className="cs-count">({PRINT_ITEMS.length})</span>
            </header>
            <div className="cs-grid">
              {PRINT_ITEMS.map((item) => (
                <PresetTile key={item.key} item={item} onPick={onPick} />
              ))}
            </div>
          </section>
        )}

        {(tab === "presentation" || tab === "all") && (
          <section className="cs-section">
            <header className="cs-section-head">
              <PlatformBadge group="presentation" />
              <span>{tr("Presentation", "Presentasi")}</span>
              <span className="cs-count">({PRESENTATION_ITEMS.length})</span>
            </header>
            <div className="cs-grid">
              {PRESENTATION_ITEMS.map((item) => (
                <PresetTile key={item.key} item={item} onPick={onPick} />
              ))}
            </div>
          </section>
        )}

        {(tab === "ads" || tab === "all") && (
          <section className="cs-section">
            <header className="cs-section-head">
              <PlatformBadge group="ads" />
              <span>{tr("Digital Ads", "Iklan Digital")}</span>
              <span className="cs-count">({ADS_ITEMS.length})</span>
            </header>
            <div className="cs-grid">
              {ADS_ITEMS.map((item) => (
                <PresetTile key={item.key} item={item} onPick={onPick} />
              ))}
            </div>
          </section>
        )}
      </div>

      <div className="cs-footer">
        <span className="cs-custom-label">{tr("Custom frame size", "Ukuran frame kustom")}</span>
        <div className="cs-custom">
          <div className="cs-custom-group">
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min={1}
              placeholder="W"
              aria-label={tr("Width", "Lebar")}
              style={{ width: `${Math.max(4, w.length + 2.5)}ch` }}
              value={w}
              onChange={(e) => setW(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submitCustom()}
            />
            <span className="cs-custom-x">×</span>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min={1}
              placeholder="H"
              aria-label={tr("Height", "Tinggi")}
              style={{ width: `${Math.max(4, h.length + 2.5)}ch` }}
              value={h}
              onChange={(e) => setH(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submitCustom()}
            />
            <select
              className="cs-unit"
              aria-label={tr("Unit", "Satuan")}
              value={unit}
              onChange={(e) => setUnit(e.target.value as SizeUnit)}
            >
              <option value="px">px</option>
              <option value="mm">mm</option>
              <option value="cm">cm</option>
              <option value="in">in</option>
            </select>
          </div>
          <button
            type="button"
            className="cs-custom-go"
            disabled={!valid}
            onClick={submitCustom}
            title={
              outOfRange
                ? tr("Size must be between 16 px and 32,000 px", "Ukuran harus antara 16 px hingga 32.000 px")
                : tr("Create custom page", "Buat halaman ukuran kustom")
            }
          >
            <Icon name="plus" size={13} />
            <span>{tr("Create", "Buat")}</span>
          </button>
        </div>
      </div>
      {outOfRange && (
        <div className="cs-custom-hint">
          {tr(
            `Converted size (${widthPx.toLocaleString()} × ${heightPx.toLocaleString()} px) exceeds the 16–32,000 px limit.`,
            `Ukuran konversi (${widthPx.toLocaleString()} × ${heightPx.toLocaleString()} px) di luar batas 16–32.000 px.`,
          )}
        </div>
      )}
    </div>
  );
}
