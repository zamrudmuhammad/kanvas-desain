import { useEffect, useRef, useState } from "react";
import { Icon } from "../icons";

export interface SidebarItem {
  id: string;
  title: string;
  running: boolean;
  active: boolean;
}

interface SidebarProps {
  drafts: SidebarItem[];
  folders: SidebarItem[];
  rootName: string;
  onOpen: (projectId: string) => void;
  onNewDraft: () => void;
  onAddProject: () => void;
  onDelete: (projectId: string) => void;
  onSettings: () => void;
}

const SEARCH_SHORTCUT = navigator.userAgent.includes("Mac") ? "⌘F" : "Ctrl F";

export function Sidebar({
  drafts,
  folders,
  rootName,
  onOpen,
  onNewDraft,
  onAddProject,
  onDelete,
  onSettings,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const term = query.trim().toLowerCase();
  const matches = (items: SidebarItem[]) =>
    term === "" ? items : items.filter((item) => item.title.toLowerCase().includes(term));
  const visibleDrafts = matches(drafts);
  const visibleFolders = matches(folders);

  const row = (item: SidebarItem) => (
    <li key={item.id} className="side-row">
      <button
        type="button"
        className={item.active ? "side-item active" : "side-item"}
        aria-current={item.active ? "true" : undefined}
        onClick={() => onOpen(item.id)}
      >
        <Icon name="file" size={15} />
        <span className="side-title">{item.title}</span>
        {item.running && <span className="tab-dot live" aria-label="Sedang berjalan" />}
      </button>
      <button
        type="button"
        className="side-del"
        aria-label={`Hapus ${item.title}`}
        title="Hapus proyek"
        onClick={() => onDelete(item.id)}
      >
        <Icon name="x" size={12} />
      </button>
    </li>
  );

  return (
    <aside className="sidebar" aria-label="Sidebar">
      <div className="sidebar-top" data-tauri-drag-region />
      <div className="sidebar-body">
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
