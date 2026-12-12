import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { conceptHandoff, conceptPromote, isTauri, type FolderEntry } from "../agent";
import { Icon } from "../icons";
import type { Project } from "../workspace/store";

interface PromoteConceptDialogProps {
  concept: Project;
  existingProjects: Project[];
  onClose: () => void;
  onPromoted: (folder: FolderEntry, moved: boolean) => Promise<void>;
  onHandedOff: (targetProject: Project, conceptsSubdir: string) => void;
}

export function PromoteConceptDialog({
  concept,
  existingProjects,
  onClose,
  onPromoted,
  onHandedOff,
}: PromoteConceptDialogProps) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [name, setName] = useState(
    concept.title
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "") || "my-project",
  );
  const [parentDir, setParentDir] = useState("");
  const [initGit, setInitGit] = useState(true);
  const [moveSource, setMoveSource] = useState(true);
  const [selectedProjectId, setSelectedProjectId] = useState(existingProjects[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickParent = async () => {
    if (!isTauri()) return;
    const picked = await open({ directory: true, multiple: false }).catch(() => null);
    if (typeof picked === "string") setParentDir(picked);
  };

  const handleSubmitNew = async () => {
    setBusy(true);
    setError(null);
    try {
      const folder = await conceptPromote(
        concept.dir,
        name.trim(),
        initGit,
        moveSource,
        parentDir.trim() || undefined,
      );
      await onPromoted(folder, moveSource);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitExisting = async () => {
    const target = existingProjects.find((p) => p.id === selectedProjectId);
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const slug = name.trim() || "concept";
      const dest = await conceptHandoff(concept.dir, target.repoDir ?? target.dir, slug);
      onHandedOff(target, dest);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="dialog add-dialog" role="dialog" aria-modal="true" aria-label="Turn into Project">
        <header className="add-head">
          <h3>Jadikan Project</h3>
          <button type="button" className="icon-btn small" disabled={busy} onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </header>

        <div className="add-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "new"}
            className={mode === "new" ? "add-tab active" : "add-tab"}
            onClick={() => setMode("new")}
          >
            New Project / Repo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "existing"}
            className={mode === "existing" ? "add-tab active" : "add-tab"}
            disabled={existingProjects.length === 0}
            onClick={() => setMode("existing")}
          >
            Existing Project
          </button>
        </div>

        {mode === "new" ? (
          <div className="add-body">
            <label className="add-field">
              <span>Nama Project</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="nama-project"
              />
            </label>
            <div className="add-field">
              <span>Lokasi Folder (opsional, default ~/Documents/Kanvas Desain)</span>
              <div className="add-inline">
                <input
                  type="text"
                  value={parentDir}
                  onChange={(e) => setParentDir(e.target.value)}
                  placeholder="Default workspace folder"
                />
                <button type="button" className="btn-secondary" onClick={() => void pickParent()}>
                  Pilih...
                </button>
              </div>
            </div>
            <label className="add-check">
              <input type="checkbox" checked={initGit} onChange={(e) => setInitGit(e.target.checked)} />
              <span>Initialize Git repository (`git init`)</span>
            </label>
            <label className="add-check">
              <input type="checkbox" checked={moveSource} onChange={(e) => setMoveSource(e.target.checked)} />
              <span>Pindahkan dari Concepts ke Projects (tanpa duplikat)</span>
            </label>
            {error && <p className="add-error">{error}</p>}
            <div className="add-actions">
              <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>
                Batal
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={busy || !name.trim()}
                onClick={() => void handleSubmitNew()}
              >
                {busy ? "Memproses..." : "Buat Project"}
              </button>
            </div>
          </div>
        ) : (
          <div className="add-body">
            <label className="add-field">
              <span>Pilih Project Tujuan</span>
              <select value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)}>
                {existingProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="add-field">
              <span>Nama subfolder di _concepts/</span>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            {error && <p className="add-error">{error}</p>}
            <div className="add-actions">
              <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>
                Batal
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={busy || !selectedProjectId}
                onClick={() => void handleSubmitExisting()}
              >
                {busy ? "Menyalin..." : "Hand off ke Project"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
