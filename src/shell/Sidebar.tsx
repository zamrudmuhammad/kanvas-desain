import { useEffect, useRef, useState } from "react";
import { BrandLogo, Icon } from "../icons";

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
  onOpen: (projectId: string) => void;
  onNewDraft: () => void;
  onAddProject: () => void;
  onDelete: (projectId: string) => Promise<void>;
  onSettings: () => void;
  onExpand?: () => void;
}

const SEARCH_SHORTCUT = navigator.userAgent.includes("Mac") ? "⌘F" : "Ctrl F";

export function Sidebar({
  collapsed = false,
  drafts,
  folders,
  rootName,
  onOpen,
  onNewDraft,
  onAddProject,
  onDelete,
  onSettings,
  onExpand,
}: SidebarProps) {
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

  const row = (item: SidebarItem) => {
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
          <Icon name="file" size={15} />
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

  if (collapsed) {
    const allItems = [...folders, ...drafts];
    return (
      <aside className="sidebar sidebar-rail" aria-label="Sidebar ringkas">
        <div className="sidebar-top" data-tauri-drag-region />
        <div className="sidebar-rail-body">
          <button
            type="button"
            className="sidebar-rail-brand"
            title="Perluas sidebar"
            aria-label="Perluas sidebar"
            onClick={onExpand}
          >
            <BrandLogo className="sidebar-logo" size={22} />
          </button>
          <button
            type="button"
            className="rail-btn"
            title="Draft baru"
            aria-label="Draft baru"
            onClick={onNewDraft}
          >
            <Icon name="plus" size={16} />
          </button>
          <button
            type="button"
            className="rail-btn"
            title="Cari proyek"
            aria-label="Cari proyek"
            onClick={onExpand}
          >
            <Icon name="search" size={16} />
          </button>
          {allItems.length > 0 && <span className="rail-sep" aria-hidden="true" />}
          <div className="rail-list" role="list" aria-label="Daftar proyek">
            {allItems.map((item) => (
              <button
                key={item.id}
                type="button"
                role="listitem"
                className={item.active ? "rail-item active" : "rail-item"}
                title={item.title}
                aria-label={item.title}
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
            title="Tambah proyek"
            aria-label="Tambah proyek"
            onClick={onAddProject}
          >
            <Icon name="folder" size={16} />
          </button>
        </div>
        <div className="sidebar-rail-foot">
          <button
            type="button"
            className="rail-btn"
            title="Pengaturan"
            aria-label="Pengaturan"
            onClick={onSettings}
          >
            <Icon name="settings" size={16} />
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="sidebar" aria-label="Sidebar">
      <div className="sidebar-top" data-tauri-drag-region />
      <div className="sidebar-body">
        <div className="sidebar-brand">
          <BrandLogo className="sidebar-logo" size={24} />
        </div>
        <button type="button" className="side-btn" onClick={onNewDraft}>
          <Icon name="plus" size={15} />
          Draft baru
        </button>
        <label className="side-search">
          <Icon name="search" size={15} />
          <input
            ref={search}
            type="text"
            value={query}
            placeholder="Cari proyek"
            aria-label="Cari proyek"
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
          />
          <kbd>{SEARCH_SHORTCUT}</kbd>
        </label>

        <div className="side-label">Draft</div>
        <ul className="side-list">
          {visibleDrafts.map(row)}
          {visibleDrafts.length === 0 && <li className="side-empty">Belum ada draft.</li>}
        </ul>

        <div className="side-label side-label-row">
          <span>{rootName}</span>
          <button
            type="button"
            className="icon-btn small"
            aria-label="Tambah proyek"
            title="Tambah proyek"
            onClick={onAddProject}
          >
            <Icon name="plus" size={14} />
          </button>
        </div>
        <ul className="side-list">
          {visibleFolders.map(row)}
          {visibleFolders.length === 0 && <li className="side-empty">Belum ada folder.</li>}
        </ul>
      </div>
      <div className="sidebar-foot">
        <button type="button" className="side-btn" onClick={onSettings}>
          <Icon name="settings" size={15} />
          Pengaturan
        </button>
      </div>
    </aside>
  );
}
