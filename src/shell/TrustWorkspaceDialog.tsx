interface TrustWorkspaceDialogProps {
  dir: string;
  onCancel: () => void;
  onTrust: () => void;
}

export function TrustWorkspaceDialog({ dir, onCancel, onTrust }: TrustWorkspaceDialogProps) {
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
          Percayai workspace ini?
        </h3>
        <p className="trust-desc">
          Claude Code dapat membaca, menulis, atau menjalankan berkas di folder ini. Lanjutkan
          hanya jika Anda percaya pada workspace ini.
        </p>
        <div className="trust-path">{dir}</div>
        <p className="trust-note">
          Sistem operasi mungkin meminta izin untuk mengakses folder ini. Klik Izinkan pada prompt
          agar agen dapat dimulai di sini.
        </p>
        <div className="trust-actions">
          <button type="button" className="btn" onClick={onCancel}>
            Batalkan
          </button>
          <button type="button" className="btn primary" autoFocus onClick={onTrust}>
            Percayai workspace
          </button>
        </div>
      </div>
    </div>
  );
}
