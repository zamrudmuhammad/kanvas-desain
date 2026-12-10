import { useEffect, useRef, useState } from "react";
import { useLang } from "../i18n";
import { BrandLogo, Icon, type IconName } from "../icons";
import { CanvasModeSwitch, type CanvasMode } from "./CanvasModeSwitch";

export interface SidebarItem {
  id: string;
  title: string;
  running: boolean;
  active: boolean;
  external?: boolean;
}

interface SidebarProps {
  collapsed?: boolean;
  drafts: SidebarItem[];
  folders: SidebarItem[];
  rootName: string;
  /** Current canvas mode; null hides the mode switch (no project open). */
  canvasMode?: CanvasMode | null;
  onCanvasMode?: (mode: CanvasMode) => void;
  userEmail?: string | null;
  userOnline?: boolean;
  onOpen: (projectId: string) => void;
  onNewDraft: () => void;
  onAddProject: () => void;
  onDelete: (projectId: string) => Promise<void>;
  onSettings: () => void;
  onExpand?: () => void;
  onCollapse?: () => void;
}

const SEARCH_SHORTCUT = navigator.userAgent.includes("Mac") ? "⌘F" : "Ctrl F";

export function Sidebar({
  collapsed = false,
  drafts,
  folders,
  rootName,
  canvasMode = null,
  onCanvasMode,
  userEmail,
  userOnline = false,
  onOpen,
  onNewDraft,
  onAddProject,
  onDelete,
  onSettings,
  onExpand,
  onCollapse,
}: SidebarProps) {
  const { tr } = useLang();
  const [query, setQuery] = useState("");
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        search.current?.focus();
        search.current?.select();
      } else if (event.key === "Escape" && confirmingId !== null && deletingId === null) {
        setConfirmingId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmingId, deletingId]);

  const confirmDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDelete(id);
      setConfirmingId(null);
    } catch (reason) {
      window.alert(String(reason));
    } finally {
      setDeletingId(null);
    }
  };

  const term = query.trim().toLowerCase();
  const matches = (items: SidebarItem[]) =>
    term === "" ? items : items.filter((item) => item.title.toLowerCase().includes(term));
  const visibleDrafts = matches(drafts);
  const visibleFolders = matches(folders);

  const row = (item: SidebarItem, icon: IconName) => {
    const confirming = confirmingId === item.id;
    const busy = deletingId === item.id;
    return (
      <li key={item.id} className={confirming ? "side-row confirming" : "side-row"}>
        <button
          type="button"
          className={item.active ? "side-item active" : "side-item"}
          aria-current={item.active ? "true" : undefined}
          onClick={() => {
            if (confirming) setConfirmingId(null);
            onOpen(item.id);
          }}
        >
          <Icon name={icon} size={15} />
          <span className="side-title">{item.title}</span>
          {item.running && <span className="tab-dot live" aria-label="Sedang berjalan" />}
        </button>
        {confirming ? (
          <div className="side-confirm" role="group" aria-label={`Konfirmasi hapus ${item.title}`}>
            <button
              type="button"
              className="side-confirm-btn cancel"
              disabled={busy}
              onClick={() => setConfirmingId(null)}
            >
              Batal
            </button>
            <button
              type="button"
              className="side-confirm-btn danger"
              disabled={busy}
              onClick={() => void confirmDelete(item.id)}
            >
              {busy ? "..." : item.external ? "Lepas" : "Hapus"}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="side-del"
            aria-label={`Hapus ${item.title}`}
            title="Hapus proyek"
            onClick={() => setConfirmingId(item.id)}
          >
            <Icon name="x" size={12} />
          </button>
        )}
      </li>
    );
  };

  const allItems = [...folders, ...drafts];

  return (
    <aside
      className={collapsed ? "sidebar sidebar-rail" : "sidebar"}
      aria-label={collapsed ? tr("Compact sidebar", "Sidebar ringkas") : "Sidebar"}
    >
      <div className="sidebar-top" data-tauri-drag-region />

      <div className="sidebar-rail-wrap" aria-hidden={!collapsed}>
        <div className="sidebar-rail-body">
          <button
            type="button"
            className="sidebar-rail-brand"
            data-tooltip={tr("Expand sidebar", "Perluas sidebar")}
            aria-label={tr("Expand sidebar", "Perluas sidebar")}
            tabIndex={collapsed ? 0 : -1}
            onClick={onExpand}
          >
            <BrandLogo className="sidebar-logo" size={26} />
          </button>
          <button
            type="button"
            className="rail-btn"
            data-tooltip={tr("Show sidebar", "Tampilkan sidebar")}
            aria-label={tr("Show sidebar", "Tampilkan sidebar")}
            tabIndex={collapsed ? 0 : -1}
            onClick={onExpand}
          >
            <Icon name="panel" size={16} />
          </button>
          <button
            type="button"
            className="rail-btn"
            data-tooltip={tr("New draft", "Draft baru")}
            aria-label={tr("New draft", "Draft baru")}
            tabIndex={collapsed ? 0 : -1}
            onClick={onNewDraft}
          >
            <Icon name="plus" size={16} />
          </button>
          <button
            type="button"
            className="rail-btn"
            data-tooltip={tr("Search projects", "Cari proyek")}
            aria-label={tr("Search projects", "Cari proyek")}
            tabIndex={collapsed ? 0 : -1}
            onClick={onExpand}
          >
            <Icon name="search" size={16} />
          </button>
          {canvasMode && onCanvasMode && (
            <CanvasModeSwitch
              mode={canvasMode}
              onChange={onCanvasMode}
              variant="rail"
              tabIndex={collapsed ? 0 : -1}
            />
          )}
          {allItems.length > 0 && <span className="rail-sep" aria-hidden="true" />}
          <div className="rail-list" role="list" aria-label={tr("Project list", "Daftar proyek")}>
            {allItems.map((item) => (
              <button
                key={item.id}
                type="button"
                role="listitem"
                className={item.active ? "rail-item active" : "rail-item"}
                data-tooltip={item.title}
                aria-label={item.title}
                tabIndex={collapsed ? 0 : -1}
                onClick={() => onOpen(item.id)}
              >
                <span className="rail-badge">{item.title.charAt(0).toUpperCase() || "?"}</span>
                {item.running && <span className="rail-dot" aria-hidden="true" />}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="rail-btn"
            data-tooltip={tr("Add project", "Tambah proyek")}
            aria-label={tr("Add project", "Tambah proyek")}
            tabIndex={collapsed ? 0 : -1}
            onClick={onAddProject}
          >
            <Icon name="folder" size={16} />
          </button>
        </div>
        <div className="sidebar-rail-foot">
          <button
            type="button"
            className="rail-btn"
            data-tooltip={tr("Settings", "Pengaturan")}
            aria-label={tr("Settings", "Pengaturan")}
            tabIndex={collapsed ? 0 : -1}
            onClick={onSettings}
          >
            <Icon name="settings" size={16} />
          </button>
        </div>
      </div>

      <div className="sidebar-full-wrap" aria-hidden={collapsed}>
        <div className="sidebar-body">
          <div className="sidebar-brand" data-tauri-drag-region>
            <button
              type="button"
              className="sidebar-rail-brand"
              data-tooltip={tr("Hide sidebar", "Sembunyikan sidebar")}
              data-tooltip-align="left"
              aria-label={tr("Hide sidebar", "Sembunyikan sidebar")}
              tabIndex={collapsed ? -1 : 0}
              onClick={onCollapse}
            >
              <BrandLogo className="sidebar-logo" size={28} />
            </button>
            <button
              type="button"
              className="icon-btn"
              data-tooltip={tr("Hide sidebar", "Sembunyikan sidebar")}
              data-tooltip-align="right"
              aria-label={tr("Hide sidebar", "Sembunyikan sidebar")}
              tabIndex={collapsed ? -1 : 0}
              onClick={onCollapse}
            >
              <Icon name="panel" size={16} />
            </button>
          </div>
          {canvasMode && onCanvasMode && (
            <div className="side-mode">
              <CanvasModeSwitch
                mode={canvasMode}
                onChange={onCanvasMode}
                tabIndex={collapsed ? -1 : 0}
              />
            </div>
          )}
          <button type="button" className="side-btn" tabIndex={collapsed ? -1 : 0} onClick={onNewDraft}>
            <Icon name="plus" size={15} />
            {tr("New draft", "Draft baru")}
          </button>
          <label className="side-search">
            <Icon name="search" size={15} />
            <input
              ref={search}
              type="text"
              value={query}
              placeholder={tr("Search projects", "Cari proyek")}
              aria-label={tr("Search projects", "Cari proyek")}
              spellCheck={false}
              tabIndex={collapsed ? -1 : 0}
              onChange={(event) => setQuery(event.target.value)}
            />
            <kbd>{SEARCH_SHORTCUT}</kbd>
          </label>

          <div className="side-label">{tr("Drafts", "Draft")}</div>
          <ul className="side-list">
            {visibleDrafts.map((item) => row(item, "file"))}
            {visibleDrafts.length === 0 && (
              <li className="side-empty">{tr("No drafts yet.", "Belum ada draft.")}</li>
            )}
          </ul>

          <div className="side-label side-label-row">
            <span>{rootName}</span>
            <button
              type="button"
              className="icon-btn small"
              aria-label={tr("Add project", "Tambah proyek")}
              data-tooltip={tr("Add project", "Tambah proyek")}
              data-tooltip-align="right"
              tabIndex={collapsed ? -1 : 0}
              onClick={onAddProject}
            >
              <Icon name="plus" size={14} />
            </button>
          </div>
          <ul className="side-list">
            {visibleFolders.map((item) => row(item, "folder"))}
            {visibleFolders.length === 0 && (
              <li className="side-empty">{tr("No folders yet.", "Belum ada folder.")}</li>
            )}
          </ul>
        </div>
        <div className="sidebar-foot">
          <button
            type="button"
            className="sidebar-promo-card"
            tabIndex={collapsed ? -1 : 0}
            onClick={onSettings}
          >
            <div className="sidebar-promo-text">
              <strong>{tr("Share Kanvas", "Bagikan Kanvas")}</strong>
              <span>{tr("Realtime AI design studio", "Studio desain AI realtime")}</span>
            </div>
            <div className="sidebar-promo-art" aria-hidden="true">
              <svg viewBox="0 0 64 56" width="58" height="50" fill="none">
                <defs>
                  <linearGradient id="kanvasPromoGrad" x1="0" y1="56" x2="64" y2="0" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#93c5fd" />
                    <stop offset="50%" stopColor="#c084fc" />
                    <stop offset="100%" stopColor="#fb7185" />
                  </linearGradient>
                </defs>
                <path
                  d="M22 6c-6 0-11 4.5-11 10.5 0 2 .6 3.9 1.6 5.5C7.8 23.6 4.5 28 4.5 33.2c0 5.8 4.2 10.6 9.8 11.4-.4 1.3-.6 2.7-.6 4.1 0 3.2.9 5.3 2.5 7.3H64V6H22z"
                  fill="url(#kanvasPromoGrad)"
                />
                <path
                  d="M42 18l2.2 6.8L51 27l-6.8 2.2L42 36l-2.2-6.8L33 27l6.8-2.2L42 18z"
                  fill="#ffffff"
                  fillOpacity="0.95"
                />
              </svg>
            </div>
          </button>

          <div className="sidebar-profile-row">
            <button
              type="button"
              className="sidebar-profile-btn"
              tabIndex={collapsed ? -1 : 0}
              onClick={onSettings}
              title={userEmail || tr("Account & settings", "Akun & pengaturan")}
            >
              <span className="sidebar-avatar">
                {(userEmail ?? "Z").charAt(0).toUpperCase()}
                <span className={userOnline ? "sidebar-avatar-dot online" : "sidebar-avatar-dot"} />
              </span>
              <span className="sidebar-profile-label">
                {userEmail || tr("Account", "Akun")}
              </span>
            </button>
            <button
              type="button"
              className="icon-btn small"
              aria-label={tr("Settings", "Pengaturan")}
              data-tooltip={tr("Settings", "Pengaturan")}
              data-tooltip-align="right"
              tabIndex={collapsed ? -1 : 0}
              onClick={onSettings}
            >
              <Icon name="settings" size={15} />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
