import { useEffect, useRef, useState } from "react";
import type { ClaudeStatus } from "../agent";
import { useLang, type Lang } from "../i18n";
import { Icon, type IconName } from "../icons";
import { getShowFps, setShowFps } from "../settings/general";

export type ThemeChoice = "light" | "system" | "dark";

const LANGUAGES: { value: Lang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "id", label: "Indonesia" },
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
  const { lang, setLang, tr } = useLang();
  const panel = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(status?.binaryPath ?? "");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showFps, setFps] = useState(getShowFps);

  const themes: { value: ThemeChoice; label: string; icon: IconName }[] = [
    { value: "light", label: tr("Light", "Terang"), icon: "sun" },
    { value: "system", label: tr("System", "Sistem"), icon: "monitor" },
    { value: "dark", label: tr("Dark", "Gelap"), icon: "moon" },
  ];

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
    : tr("Unknown", "Tidak diketahui");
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
    <div ref={panel} className="popover account" role="dialog" aria-label={tr("Account", "Akun")}>
      <div className="account-email">{status?.email ?? tr("Not signed in", "Belum login")}</div>
      <div className="account-org">
        <span className="org-mark" aria-hidden="true" />
        <div>
          <strong>{status?.orgName ?? tr("Claude Account", "Akun Claude")}</strong>
          <span>
            {plan} · {status?.loggedIn ? tr("Active", "Aktif") : tr("Inactive", "Belum aktif")}
          </span>
        </div>
      </div>
      <div className="account-section">
        <span className="section-label">{tr("Appearance", "Tampilan")}</span>
        <div className="segmented" role="radiogroup" aria-label={tr("Appearance", "Tampilan")}>
          {themes.map((choice) => (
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
        <span className="section-label">{tr("Language", "Bahasa")}</span>
        <div className="segmented" role="radiogroup" aria-label={tr("Language", "Bahasa")}>
          {LANGUAGES.map((choice) => (
            <button
              key={choice.value}
              type="button"
              role="radio"
              aria-checked={lang === choice.value}
              onClick={() => setLang(choice.value)}
            >
              {choice.label}
            </button>
          ))}
        </div>
      </div>
      <div className="account-section">
        <span className="section-label">{tr("General", "Umum")}</span>
        <button
          type="button"
          role="switch"
          aria-checked={showFps}
          className="account-switch"
          onClick={() => {
            const next = !showFps;
            setShowFps(next);
            setFps(next);
          }}
        >
          <span>{tr("Show FPS counter", "Tampilkan penghitung FPS")}</span>
          <span className="switch-track" data-on={showFps}>
            <span className="switch-knob" />
          </span>
        </button>
      </div>
      <div className="account-section">
        <span className="section-label">Claude CLI</span>
        {missing ? (
          <div className="install-block">
            <p className="cli-path">
              {tr("Claude Code is not installed on this machine.", "Claude Code belum terpasang di mesin ini.")}
            </p>
            {confirming ? (
              <>
                <p className="cli-path">
                  {tr(
                    "Official Anthropic installer command that will run:",
                    "Perintah dari installer resmi Anthropic yang akan dijalankan:",
                  )}
                </p>
                <code className="install-cmd">{INSTALL_COMMAND}</code>
                <div className="cli-form">
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={busy}
                    onClick={() => setConfirming(false)}
                  >
                    {tr("Cancel", "Batal")}
                  </button>
                  <button type="button" className="btn primary" disabled={busy} onClick={() => void install()}>
                    {tr("Install", "Setuju, pasang")}
                  </button>
                </div>
                {busy && (
                  <p className="cli-path">
                    {tr("Installing. This may take a few minutes.", "Sedang memasang. Proses ini bisa memakan beberapa menit.")}
                  </p>
                )}
              </>
            ) : (
              <button type="button" className="btn primary" onClick={() => setConfirming(true)}>
                {tr("Install Claude Code", "Pasang Claude Code")}
              </button>
            )}
          </div>
        ) : (
          <>
            <p className="cli-path" title={status?.binaryPath ?? undefined}>
              {status?.binaryPath ?? tr("Checking Claude CLI...", "Memeriksa Claude CLI...")}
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
                placeholder="/path/to/claude"
                aria-label="Claude CLI Path"
                spellCheck={false}
                onChange={(event) => setDraft(event.target.value)}
              />
              <button type="submit" className="btn primary" disabled={busy || draft.trim() === ""}>
                {tr("Save", "Simpan")}
              </button>
            </form>
            <button
              type="button"
              className="btn ghost cli-reset"
              disabled={busy}
              onClick={() => void savePath(null)}
            >
              {tr("Use default path", "Pakai path default")}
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
