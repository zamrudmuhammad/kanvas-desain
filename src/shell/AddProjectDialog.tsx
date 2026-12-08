import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { isTauri, pickFolder } from "../agent";
import { Icon } from "../icons";

type Mode = "existing" | "clone" | "new";

interface AddProjectDialogProps {
  onClose: () => void;
  onExisting: (dir: string) => Promise<void>;
  onClone: (url: string, name: string) => Promise<void>;
  onNew: (name: string) => Promise<void>;
}

const TABS: { value: Mode; label: string }[] = [
  { value: "existing", label: "Existing" },
  { value: "clone", label: "Clone" },
  { value: "new", label: "New folder" },
];

export function AddProjectDialog({ onClose, onExisting, onClone, onNew }: AddProjectDialogProps) {
  const [mode, setMode] = useState<Mode>("existing");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");

  /** Runs one action; closes the dialog on success, shows the message on failure. */
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
      onClose();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const browse = async () => {
    let picked: string | string[] | null | undefined;
    try {
      picked = isTauri()
        ? await open({ directory: true, multiple: false })
        : await pickFolder();
    } catch (reason) {
      setError(String(reason));
      return;
    }
    if (picked === undefined) {
      setError("Pemilih folder native hanya tersedia saat server lokal atau Tauri berjalan. Gunakan tab New folder untuk preview offline.");
      return;
    }
    if (typeof picked !== "string") return;
    const dir = picked;
    await run(() => onExisting(dir));
  };

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="dialog add-dialog" role="dialog" aria-modal="true" aria-label="Tambah proyek">
        <header className="add-head">
          <h3>Tambah proyek</h3>
          <button
            type="button"
            className="icon-btn small"
            aria-label="Tutup"
            title="Tutup"
            disabled={busy}
            onClick={onClose}
          >
            <Icon name="x" size={14} />
          </button>
        </header>

        <div className="segmented add-tabs" role="tablist" aria-label="Jenis proyek">
          {TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={mode === tab.value}
              disabled={busy}
              onClick={() => {
                setMode(tab.value);
                setError(null);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {mode === "existing" && (
          <div className="add-pane">
            <p>Pilih folder yang sudah ada di Mac Anda. Filenya tetap di lokasinya.</p>
            <div className="dialog-actions">
              <button type="button" className="btn primary" disabled={busy} onClick={() => void browse()}>
                {busy ? "Membuka..." : "Browse"}
              </button>
            </div>
          </div>
        )}

        {mode === "clone" && (
          <form
            className="add-pane"
            onSubmit={(event) => {
              event.preventDefault();
              if (url.trim() === "") return;
              void run(() => onClone(url.trim(), name));
            }}
          >
            <p>
              Clone repo Git ke folder Kanvas Desain. Repo privat memakai login Git yang sudah
              tersimpan di Mac.
            </p>
            <label className="add-field">
              <span>URL repo</span>
              <input
                type="text"
                value={url}
                placeholder="https://github.com/owner/repo.git"
                spellCheck={false}
                disabled={busy}
                onChange={(event) => setUrl(event.target.value)}
              />
            </label>
            <label className="add-field">
              <span>Nama folder (opsional)</span>
              <input
                type="text"
                value={name}
                placeholder="Mengikuti nama repo"
                spellCheck={false}
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <div className="dialog-actions">
              <button type="submit" className="btn primary" disabled={busy || url.trim() === ""}>
                {busy ? "Mengkloning..." : "Clone"}
              </button>
            </div>
          </form>
        )}

        {mode === "new" && (
          <form
            className="add-pane"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() === "") return;
              void run(() => onNew(name.trim()));
            }}
          >
            <p>Buat folder baru di Kanvas Desain.</p>
            <label className="add-field">
              <span>Nama folder</span>
              <input
                type="text"
                value={name}
                placeholder="mis. banner-promo"
                spellCheck={false}
                autoFocus
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <div className="dialog-actions">
              <button type="submit" className="btn primary" disabled={busy || name.trim() === ""}>
                Buat
              </button>
            </div>
          </form>
        )}

        {error && (
          <p className="cli-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
