import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { gitClone, isTauri, pickFolder, type FolderEntry } from "../agent";
import { useLang } from "../i18n";
import { Icon } from "../icons";

type Mode = "existing" | "new" | "clone";

/** Work subfolder the app creates inside an added folder; keep in sync with `DESIGN_WORK_SUBDIR` in Rust. */
const WORK_SUBDIR = "_concepts";

interface AddProjectDialogProps {
  onClose: () => void;
  onExisting: (dir: string) => Promise<void>;
  onNew: (name: string) => Promise<void>;
  onCloned?: (folder: FolderEntry) => Promise<void>;
}

export function AddProjectDialog({ onClose, onExisting, onNew, onCloned }: AddProjectDialogProps) {
  const { tr } = useLang();
  const [mode, setMode] = useState<Mode>("existing");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [cloneUrl, setCloneUrl] = useState("");

  const tabs: { value: Mode; label: string }[] = [
    { value: "existing", label: tr("Existing project", "Proyek yang ada") },
    { value: "new", label: tr("New project", "Proyek baru") },
    { value: "clone", label: tr("Clone Git", "Clone Git") },
  ];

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
      setError(
        tr(
          "The folder picker needs the desktop app. Use the New project tab to try things out.",
          "Pemilih folder hanya ada di aplikasi desktop. Pakai tab Proyek baru untuk mencoba.",
        ),
      );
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
      <div
        className="dialog add-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={tr("Add project", "Tambah proyek")}
      >
        <header className="add-head">
          <h3>{tr("Add project", "Tambah proyek")}</h3>
          <button
            type="button"
            className="icon-btn small"
            aria-label={tr("Close", "Tutup")}
            title={tr("Close", "Tutup")}
            disabled={busy}
            onClick={onClose}
          >
            <Icon name="x" size={14} />
          </button>
        </header>

        <div
          className="segmented add-tabs"
          role="tablist"
          aria-label={tr("Project type", "Jenis proyek")}
        >
          {tabs.map((tab) => (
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
            <div className="add-lead">
              <strong>{tr("Pick your project folder", "Pilih folder proyek Anda")}</strong>
              <p>
                {tr(
                  "Your project files stay where they are. Nothing is moved or changed.",
                  "File proyek Anda tetap di lokasinya. Tidak ada yang dipindah atau diubah.",
                )}
              </p>
            </div>

            <div
              className="add-tree"
              role="img"
              aria-label={tr(
                `Your project folder contains your project files and a ${WORK_SUBDIR} folder for design work`,
                `Folder proyek Anda berisi file proyek dan folder ${WORK_SUBDIR} untuk hasil desain`,
              )}
            >
              <div className="add-tree-row">
                <Icon name="folder" size={15} />
                <span>{tr("Your project folder", "Folder proyek Anda")}</span>
              </div>
              <div className="add-tree-row child">
                <Icon name="file" size={15} />
                <span>{tr("Project files", "File proyek")}</span>
                <span className="add-tag">{tr("untouched", "tidak disentuh")}</span>
              </div>
              <div className="add-tree-row child work">
                <Icon name="folder" size={15} />
                <code>{WORK_SUBDIR}</code>
                <span className="add-tag accent">{tr("design work", "hasil desain")}</span>
              </div>
            </div>

            <p className="add-note">
              {tr(
                `Already have ${WORK_SUBDIR}? We use it as is and never delete its contents.`,
                `Sudah ada ${WORK_SUBDIR}? Dipakai apa adanya, isinya tidak dihapus.`,
              )}
            </p>

            <div className="dialog-actions">
              <button type="button" className="btn primary" disabled={busy} onClick={() => void browse()}>
                {busy ? tr("Opening...", "Membuka...") : tr("Choose project folder", "Pilih folder proyek")}
              </button>
            </div>
          </div>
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
            <div className="add-lead">
              <strong>{tr("Start a new project", "Mulai proyek baru")}</strong>
              <p>{tr("We create an empty folder for it.", "Kami buatkan folder kosong untuknya.")}</p>
            </div>
            <label className="add-field">
              <span>{tr("Project folder name", "Nama folder proyek")}</span>
              <input
                type="text"
                value={name}
                placeholder={tr("e.g. promo-banner", "mis. banner-promo")}
                spellCheck={false}
                autoFocus
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <div className="dialog-actions">
              <button type="submit" className="btn primary" disabled={busy || name.trim() === ""}>
                {tr("Create project", "Buat proyek")}
              </button>
            </div>
          </form>
        )}

        {mode === "clone" && (
          <form
            className="add-pane"
            onSubmit={(event) => {
              event.preventDefault();
              if (cloneUrl.trim() === "") return;
              void run(async () => {
                const entry = await gitClone(cloneUrl.trim(), undefined, name.trim() || undefined);
                await onCloned?.(entry);
              });
            }}
          >
            <div className="add-lead">
              <strong>{tr("Clone GitHub repository", "Clone repository Git")}</strong>
              <p>
                {tr(
                  "Clone a remote repo into your Projects folder with _concepts ready.",
                  "Clone repo remote ke folder Projects dengan _concepts siap pakai.",
                )}
              </p>
            </div>
            <label className="add-field">
              <span>Repository URL</span>
              <input
                type="text"
                value={cloneUrl}
                placeholder="https://github.com/user/repo.git"
                spellCheck={false}
                autoFocus
                disabled={busy}
                onChange={(event) => setCloneUrl(event.target.value)}
              />
            </label>
            <label className="add-field">
              <span>{tr("Folder name (optional)", "Nama folder (opsional)")}</span>
              <input
                type="text"
                value={name}
                placeholder={tr("Default from repo URL", "Otomatis dari URL repo")}
                spellCheck={false}
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <div className="dialog-actions">
              <button type="submit" className="btn primary" disabled={busy || cloneUrl.trim() === ""}>
                {busy ? tr("Cloning...", "Meng-clone...") : tr("Clone repository", "Clone repository")}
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
