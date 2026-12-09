import { useLang } from "../i18n";

interface TrustWorkspaceDialogProps {
  dir: string;
  onCancel: () => void;
  onTrust: () => void;
}

export function TrustWorkspaceDialog({ dir, onCancel, onTrust }: TrustWorkspaceDialogProps) {
  const { tr } = useLang();
  return (
    <div className="dialog-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="dialog trust-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="trust-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="trust-title" className="trust-title">
          {tr("Trust this workspace?", "Percayai workspace ini?")}
        </h3>
        <p className="trust-desc">
          {tr(
            "The AI agent can read and edit files in this folder. Continue only if you trust it.",
            "Agen AI dapat membaca dan mengubah berkas di folder ini. Lanjutkan hanya jika tepercaya.",
          )}
        </p>
        <div className="trust-path">{dir}</div>
        <p className="trust-note">
          {tr(
            "Click Allow if your system prompts for folder access.",
            "Klik Izinkan jika sistem meminta akses ke folder ini.",
          )}
        </p>
        <div className="trust-actions">
          <button type="button" className="btn" onClick={onCancel}>
            {tr("Cancel", "Batal")}
          </button>
          <button type="button" className="btn primary" autoFocus onClick={onTrust}>
            {tr("Trust workspace", "Percayai")}
          </button>
        </div>
      </div>
    </div>
  );
}
