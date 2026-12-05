import { Icon } from "../icons";

export interface TabInfo {
  id: string;
  title: string;
  running: boolean;
}

interface TabStripProps {
  tabs: TabInfo[];
  activeId: string | null;
  sidebarOpen: boolean;
  initial: string;
  accountOpen: boolean;
  onToggleSidebar: () => void;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
  onAccount: () => void;
}

export function TabStrip({
  tabs,
  activeId,
  sidebarOpen,
  initial,
  accountOpen,
  onToggleSidebar,
  onActivate,
  onClose,
  onNew,
  onAccount,
}: TabStripProps) {
  return (
    <header className={sidebarOpen ? "tabstrip" : "tabstrip tabstrip-inset"} data-tauri-drag-region>
      <button
        type="button"
        className="icon-btn"
        aria-label={sidebarOpen ? "Sembunyikan sidebar" : "Tampilkan sidebar"}
        title={sidebarOpen ? "Sembunyikan sidebar" : "Tampilkan sidebar"}
        onClick={onToggleSidebar}
      >
        <Icon name="panel" size={16} />
      </button>
      <div className="tabs" role="tablist" aria-label="Tab proyek" data-tauri-drag-region>
        {tabs.map((tab) => {
          const selected = tab.id === activeId;
          return (
            <div
              key={tab.id}
              role="tab"
              tabIndex={0}
              aria-selected={selected}
              className={selected ? "tab-item active" : "tab-item"}
              onClick={() => onActivate(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter") onActivate(tab.id);
              }}
            >
              <span className={tab.running ? "tab-dot live" : "tab-dot"} aria-hidden="true" />
              <span className="tab-title">{tab.title}</span>
              <button
                type="button"
                className="tab-close"
                aria-label={`Tutup ${tab.title}`}
                title="Tutup tab"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.id);
                }}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
          );
        })}
        <button type="button" className="icon-btn" aria-label="Proyek baru" title="Proyek baru" onClick={onNew}>
          <Icon name="plus" size={16} />
        </button>
      </div>
      <button
        type="button"
        className="avatar"
        data-account-trigger
        aria-label="Akun"
        aria-expanded={accountOpen}
        onClick={onAccount}
      >
        {initial}
      </button>
    </header>
  );
}
