import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../icons";
import { FONT_PAIRINGS, type FontPairing } from "../edit";

interface PairingPickerProps {
  label: string;
  value: FontPairing | null;
  onChange: (pair: FontPairing) => void;
}

/** Loads every pairing's Google Font once so the dialog can show each one in its own face. */
function loadPreviewFonts() {
  FONT_PAIRINGS.forEach((pair) => {
    const id = `ds-pick-font-${pair.id}`;
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = `https://fonts.googleapis.com/css2?family=${pair.googleQuery}&display=swap`;
    document.head.appendChild(link);
  });
}

export function PairingPicker({ label, value, onChange }: PairingPickerProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    loadPreviewFonts();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="ds-pick-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen(true)}
      >
        <span className="ds-pick-pair">
          <strong>{value?.heading ?? "Kustom"}</strong>
          {value && <small>+ {value.body}</small>}
        </span>
        <Icon name="chevronDown" size={14} />
      </button>

      {open &&
        createPortal(
          <div className="ds-pick-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
            <div className="ds-pick-dialog" role="dialog" aria-modal="true" aria-label={label}>
              <div className="ds-pick-head">
                <h3>{label}</h3>
                <button type="button" className="ds-pick-close" aria-label="Tutup" onClick={() => setOpen(false)}>
                  <Icon name="x" size={16} />
                </button>
              </div>
              <div className="ds-pick-grid">
                {FONT_PAIRINGS.map((pair) => {
                  const active = pair.id === value?.id;
                  return (
                    <button
                      key={pair.id}
                      type="button"
                      className={active ? "ds-pick-card active" : "ds-pick-card"}
                      aria-pressed={active}
                      onClick={() => {
                        onChange(pair);
                        setOpen(false);
                      }}
                    >
                      <span className="ds-pick-name" style={{ fontFamily: `'${pair.heading}', sans-serif` }}>
                        {pair.heading}
                      </span>
                      <span className="ds-pick-sub">+ {pair.body}</span>
                      <span className="ds-pick-sample" style={{ fontFamily: `'${pair.body}', sans-serif` }}>
                        Teks isi contoh, untuk membaca paragraf yang panjang dengan nyaman.
                      </span>
                      {active && (
                        <span className="ds-pick-check">
                          <Icon name="check" size={14} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
