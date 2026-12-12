import { useEffect, useRef, useState } from "react";
import { useLang } from "../i18n";
import { BrandLogo, Icon, type IconName } from "../icons";

/** Product name shown next to the logo. */
const APP_NAME = "Agenera";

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
  userEmail?: string | null;
  userOnline?: boolean;
  onOpen: (projectId: string) => void;
  projectModes?: Record<string, "concepts" | "repo">;
  onOpenProjectMode?: (projectId: string, mode: "concepts" | "repo") => void;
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
  userEmail,
  userOnline = false,
  onOpen,
  projectModes,
  onOpenProjectMode,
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
            data-tooltip={tr("Search projects", "Cari proyek")}
            aria-label={tr("Search projects", "Cari proyek")}
            tabIndex={collapsed ? 0 : -1}
            onClick={onExpand}
          >
            <Icon name="search" size={16} />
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
            <span className="sidebar-brand-name">{APP_NAME}</span>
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

          <div className="side-label side-label-row">
            <span>{tr("Concepts", "Concepts")}</span>
            <button
              type="button"
              className="icon-btn small"
              aria-label={tr("New concept", "Konsep baru")}
              data-tooltip={tr("New concept", "Konsep baru")}
              data-tooltip-align="right"
              tabIndex={collapsed ? -1 : 0}
              onClick={onNewDraft}
            >
              <Icon name="plus" size={14} />
            </button>
          </div>
          <ul className="side-list">
            {visibleDrafts.map((item) => row(item, "file"))}
            {visibleDrafts.length === 0 && (
              <li className="side-empty">{tr("No concepts yet.", "Belum ada konsep.")}</li>
            )}
          </ul>

          <div className="side-label side-label-row">
            <span>Projects</span>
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
            {visibleFolders.map((item) => {
              const mode = projectModes?.[item.id] ?? "concepts";
              return (
                <div key={item.id} className="side-project-group">
                  {row(item, "folder")}
                  {item.active && onOpenProjectMode && (
                    <div className="side-submodes" role="group" aria-label={`Mode ${item.title}`}>
                      <button
                        type="button"
                        className={mode === "concepts" ? "side-submode active" : "side-submode"}
                        onClick={() => onOpenProjectMode(item.id, "concepts")}
                      >
                        <Icon name="frame" size={13} />
                        <span>Concepts</span>
                      </button>
                      <button
                        type="button"
                        className={mode === "repo" ? "side-submode active" : "side-submode"}
                        onClick={() => onOpenProjectMode(item.id, "repo")}
                      >
                        <Icon name="code" size={13} />
                        <span>Repo</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {visibleFolders.length === 0 && (
              <li className="side-empty">{tr("No folders yet.", "Belum ada folder.")}</li>
            )}
          </ul>
        </div>
        <div className="sidebar-foot">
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
