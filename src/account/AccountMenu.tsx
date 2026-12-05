import { useEffect, useRef, useState } from "react";
import type { ClaudeStatus } from "../agent";
import { Icon, type IconName } from "../icons";

export type ThemeChoice = "light" | "system" | "dark";

const THEMES: { value: ThemeChoice; label: string; icon: IconName }[] = [
  { value: "light", label: "Terang", icon: "sun" },
  { value: "system", label: "Sistem", icon: "monitor" },
  { value: "dark", label: "Gelap", icon: "moon" },
];

const INSTALL_COMMAND = navigator.userAgent.includes("Windows")
  ? "irm https://claude.ai/install.ps1 | iex"
  : "curl -fsSL https://claude.ai/install.sh | bash";

interface AccountMenuProps {
  status: ClaudeStatus | null;
  theme: ThemeChoice;
  onTheme: (theme: ThemeChoice) => void;
  onSetPath: (path: string | null) => Promise<void>;
  onInstall: () => Promise<void>;
  onClose: () => void;
}

export function AccountMenu({
  status,
  theme,
  onTheme,
  onSetPath,
  onInstall,
  onClose,
}: AccountMenuProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(status?.binaryPath ?? "");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (panel.current?.contains(target) || target.closest("[data-account-trigger]")) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const plan = status?.subscriptionType
    ? status.subscriptionType.charAt(0).toUpperCase() + status.subscriptionType.slice(1)
    : "Tidak diketahui";
  const missing = status !== null && !status.installed;

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const savePath = (path: string | null) =>
    run(async () => {
      await onSetPath(path);
      if (path === null) setDraft("");
    });

  const install = () =>
    run(async () => {
      await onInstall();
      setConfirming(false);
    });

  return (
    <div ref={panel} className="popover account" role="dialog" aria-label="Akun">
      <div className="account-email">{status?.email ?? "Belum login"}</div>
      <div className="account-org">
        <span className="org-mark" aria-hidden="true" />
        <div>
          <strong>{status?.orgName ?? "Akun Claude"}</strong>
          <span>
            {plan} · {status?.loggedIn ? "Aktif" : "Belum aktif"}
          </span>
        </div>
      </div>
      <div className="account-section">
        <span className="section-label">Tampilan</span>
        <div className="segmented" role="radiogroup" aria-label="Tampilan">
          {THEMES.map((choice) => (
            <button
              key={choice.value}
              type="button"
              role="radio"
              aria-checked={theme === choice.value}
              onClick={() => onTheme(choice.value)}
            >
              <Icon name={choice.icon} size={15} />
              {choice.label}
            </button>
          ))}
        </div>
      </div>
      <div className="account-section">
        <span className="section-label">Claude CLI</span>
        {missing ? (
          <div className="install-block">
            <p className="cli-path">Claude Code belum terpasang di mesin ini.</p>
            {confirming ? (
              <>
                <p className="cli-path">Perintah dari installer resmi Anthropic yang akan dijalankan:</p>
                <code className="install-cmd">{INSTALL_COMMAND}</code>
                <div className="cli-form">
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={busy}
                    onClick={() => setConfirming(false)}
                  >
                    Batal
                  </button>
                  <button type="button" className="btn primary" disabled={busy} onClick={() => void install()}>
                    Setuju, pasang
                  </button>
                </div>
                {busy && (
                  <p className="cli-path">Sedang memasang. Proses ini bisa memakan beberapa menit.</p>
                )}
              </>
            ) : (
              <button type="button" className="btn primary" onClick={() => setConfirming(true)}>
                Pasang Claude Code
              </button>
            )}
          </div>
        ) : (
          <>
            <p className="cli-path" title={status?.binaryPath ?? undefined}>
              {status?.binaryPath ?? "Memeriksa Claude CLI..."}
            </p>
            <form
              className="cli-form"
              onSubmit={(event) => {
                event.preventDefault();
                const path = draft.trim();
                if (path) void savePath(path);
              }}
            >
              <input
                type="text"
                value={draft}
                placeholder="/path/ke/claude"
                aria-label="Path Claude CLI"
                spellCheck={false}
                onChange={(event) => setDraft(event.target.value)}
              />
              <button type="submit" className="btn primary" disabled={busy || draft.trim() === ""}>
                Simpan
              </button>
            </form>
            <button
              type="button"
              className="btn ghost cli-reset"
              disabled={busy}
              onClick={() => void savePath(null)}
            >
              Pakai path default
            </button>
          </>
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
