import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ClaudeStatus } from "../agent";
import { useLang, type Lang } from "../i18n";
import { Icon, type IconName } from "../icons";
import {
  CHAT_FONTS,
  CHAT_SIZES,
  DEFAULT_CHAT_SIZE,
  UI_FONTS,
  UI_SCALES,
  readChatType,
  readUiType,
  saveChatType,
  saveUiType,
  type ChatType,
  type UiScaleId,
  type UiType,
} from "./chatType";
import { getShowFps, setShowFps } from "./general";

export type ThemeChoice = "light" | "system" | "dark";

const LANGUAGES: { value: Lang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "id", label: "Indonesia" },
];

const INSTALL_COMMAND = navigator.userAgent.includes("Windows")
  ? "irm https://claude.ai/install.ps1 | iex"
  : "curl -fsSL https://claude.ai/install.sh | bash";

type SectionId = "general" | "appearance" | "cli";

interface SettingsDialogProps {
  status: ClaudeStatus | null;
  theme: ThemeChoice;
  onTheme: (theme: ThemeChoice) => void;
  onSetPath: (path: string | null) => Promise<void>;
  onInstall: () => Promise<void>;
  onClose: () => void;
}

export function SettingsDialog({ status, theme, onTheme, onSetPath, onInstall, onClose }: SettingsDialogProps) {
  const { tr } = useLang();
  const [section, setSection] = useState<SectionId>("general");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const sections: { id: SectionId; label: string; icon: IconName }[] = [
    { id: "general", label: tr("General", "Umum"), icon: "sliders" },
    { id: "appearance", label: tr("Appearance", "Tampilan"), icon: "sun" },
    { id: "cli", label: "Claude CLI", icon: "settings" },
  ];
  const current = sections.find((item) => item.id === section) ?? sections[0];

  return createPortal(
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="dialog settings-dialog" role="dialog" aria-modal="true" aria-label={tr("Settings", "Pengaturan")}>
        <header className="set-head">
          <div className="set-crumb">
            <span>{tr("Settings", "Pengaturan")}</span>
            <span aria-hidden="true">/</span>
            <strong>{current.label}</strong>
          </div>
          <button type="button" className="icon-btn" aria-label={tr("Close", "Tutup")} onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="set-body">
          <nav className="set-nav" aria-label={tr("Settings sections", "Bagian pengaturan")}>
            {sections.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={item.id === section ? "true" : undefined}
                onClick={() => setSection(item.id)}
              >
                <Icon name={item.icon} size={15} />
                {item.label}
              </button>
            ))}
          </nav>
          <div className="set-content">
            {section === "general" && <GeneralSection status={status} />}
            {section === "appearance" && <AppearanceSection theme={theme} onTheme={onTheme} />}
            {section === "cli" && <CliSection status={status} onSetPath={onSetPath} onInstall={onInstall} />}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Card({ children }: { children: ReactNode }) {
  return <div className="set-card">{children}</div>;
}

function Row({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-text">
        <span className="set-row-title">{title}</span>
        {hint && <span className="set-row-hint">{hint}</span>}
      </div>
      {children && <div className="set-row-control">{children}</div>}
    </div>
  );
}

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="set-switch" onClick={() => onChange(!on)}>
      <span className="switch-track" data-on={on}>
        <span className="switch-knob" />
      </span>
    </button>
  );
}

function GeneralSection({ status }: { status: ClaudeStatus | null }) {
  const { lang, setLang, tr } = useLang();
  const [showFps, setFps] = useState(getShowFps);
  const plan = status?.subscriptionType
    ? status.subscriptionType.charAt(0).toUpperCase() + status.subscriptionType.slice(1)
    : tr("Unknown", "Tidak diketahui");
  const active = status?.loggedIn ? tr("Active", "Aktif") : tr("Inactive", "Belum aktif");
  const fpsLabel = tr("Show FPS counter", "Tampilkan penghitung FPS");

  return (
    <>
      <Card>
        <Row
          title={status?.email ?? tr("Not signed in", "Belum login")}
          hint={`${status?.orgName ?? tr("Claude Account", "Akun Claude")} · ${plan} · ${active}`}
        />
      </Card>
      <Card>
        <Row title={tr("Language", "Bahasa")}>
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
        </Row>
        <Row
          title={fpsLabel}
          hint={tr(
            "Frame rate on the canvas. Turning it off also hides the pan and zoom log.",
            "Laju frame di canvas. Mematikannya juga menyembunyikan log pan dan zoom.",
          )}
        >
          <Switch
            on={showFps}
            label={fpsLabel}
            onChange={(next) => {
              setShowFps(next);
              setFps(next);
            }}
          />
        </Row>
      </Card>
    </>
  );
}

function AppearanceSection({ theme, onTheme }: { theme: ThemeChoice; onTheme: (theme: ThemeChoice) => void }) {
  const { tr } = useLang();
  const [ui, setUi] = useState<UiType>(readUiType);
  const [chat, setChat] = useState<ChatType>(readChatType);
  const family = CHAT_FONTS.find((item) => item.id === chat.family) ?? CHAT_FONTS[0];
  const themes: { value: ThemeChoice; label: string; icon: IconName }[] = [
    { value: "light", label: tr("Light", "Terang"), icon: "sun" },
    { value: "system", label: tr("System", "Sistem"), icon: "monitor" },
    { value: "dark", label: tr("Dark", "Gelap"), icon: "moon" },
  ];
  const changeUi = (next: UiType) => {
    setUi(next);
    saveUiType(next);
  };
  const change = (next: ChatType) => {
    setChat(next);
    saveChatType(next);
  };

  return (
    <>
      <Card>
        <Row title={tr("Theme", "Tema")}>
          <div className="segmented" role="radiogroup" aria-label={tr("Theme", "Tema")}>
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
        </Row>
      </Card>
      <h3 className="set-group">{tr("Typography", "Tipografi")}</h3>
      <Card>
        <Row
          title={tr("Interface font", "Font antarmuka")}
          hint={tr("Sidebar, toolbar, tabs, and dialogs.", "Sidebar, toolbar, tab, dan dialog.")}
        >
          <select
            className="set-select"
            aria-label={tr("Interface font", "Font antarmuka")}
            value={ui.family}
            onChange={(event) => changeUi({ ...ui, family: event.target.value })}
          >
            {UI_FONTS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
          <select
            className="set-select"
            aria-label={tr("Interface font size", "Ukuran font antarmuka")}
            value={ui.scaleId}
            onChange={(event) => changeUi({ ...ui, scaleId: event.target.value as UiScaleId })}
          >
            {UI_SCALES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </Row>
        <Row
          title={tr("Chat font", "Font chat")}
          hint={tr("Your messages and the agent's replies.", "Pesan Anda dan balasan agen.")}
        >
          <select
            className="set-select"
            aria-label={tr("Chat font", "Font chat")}
            value={chat.family}
            onChange={(event) => change({ ...chat, family: event.target.value })}
          >
            {CHAT_FONTS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
          <select
            className="set-select"
            aria-label={tr("Chat font size", "Ukuran font chat")}
            value={chat.size}
            onChange={(event) => change({ ...chat, size: Number(event.target.value) })}
          >
            {CHAT_SIZES.map((size) => (
              <option key={size} value={size}>
                {size === DEFAULT_CHAT_SIZE ? `${size} px (default)` : `${size} px`}
              </option>
            ))}
          </select>
        </Row>
        <div className="set-preview" style={{ fontFamily: family.stack, fontSize: `${chat.size}px` }}>
          Use <strong>frontend-design</strong> to fix the flaky test in surface.test.ts before shipping.
        </div>
      </Card>
    </>
  );
}

function CliSection({
  status,
  onSetPath,
  onInstall,
}: {
  status: ClaudeStatus | null;
  onSetPath: (path: string | null) => Promise<void>;
  onInstall: () => Promise<void>;
}) {
  const { tr } = useLang();
  const [draft, setDraft] = useState(status?.binaryPath ?? "");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    <Card>
      <div className="set-cli">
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
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => setConfirming(false)}>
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
            <button type="button" className="btn ghost cli-reset" disabled={busy} onClick={() => void savePath(null)}>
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
    </Card>
  );
}
