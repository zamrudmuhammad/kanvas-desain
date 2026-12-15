import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLang } from "../i18n";
import { BrandLogo, Icon, type IconName } from "../icons";
import type { DraftFolder } from "../workspace/store";

/** Product name shown next to the logo. */
const APP_NAME = "Agenera";

export interface SidebarItem {
  id: string;
  title: string;
  running: boolean;
  active: boolean;
  external?: boolean;
  folderId?: string | null;
}

interface SidebarProps {
  collapsed?: boolean;
  drafts: SidebarItem[];
  draftFolders?: DraftFolder[];
  folders: SidebarItem[];
  userEmail?: string | null;
  userOnline?: boolean;
  onOpen: (projectId: string) => void;
  projectModes?: Record<string, "concepts" | "repo">;
  onOpenProjectMode?: (projectId: string, mode: "concepts" | "repo") => void;
  onNewDraft: (folderId?: string | null) => void;
  onRenameDraftFolder?: (id: string, name: string) => void;
  onMoveDraftToFolder?: (draftId: string, folderId: string | null) => void;
  onRenameDraft?: (draftId: string, title: string) => void;
  allCanvasesActive?: boolean;
  newCanvasActive?: boolean;
  /** Folder shown on the Drafts page (null = Drafts root); undefined when that page is closed. */
  draftsHubFolderId?: string | null;
  onOpenDrafts?: (folderId: string | null) => void;
  onAllCanvases?: () => void;
  onNewCanvas?: () => void;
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
  draftFolders = [],
  folders,
  userEmail,
  userOnline = false,
  onOpen,
  projectModes,
  onOpenProjectMode,
  onNewDraft,
  onRenameDraftFolder,
  onMoveDraftToFolder,
  onRenameDraft,
  allCanvasesActive = false,
  newCanvasActive = false,
  draftsHubFolderId,
  onOpenDrafts,
  onAllCanvases,
  onNewCanvas,
  onAddProject,
  onDelete,
  onSettings,
  onExpand,
  onCollapse,
}: SidebarProps) {
  const pageOpen = draftsHubFolderId !== undefined || allCanvasesActive || newCanvasActive;
  const { tr } = useLang();
  const [query, setQuery] = useState("");
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renamingDraftId, setRenamingDraftId] = useState<string | null>(null);
  const [draftNameDraft, setDraftNameDraft] = useState("");
  const [folderNameDraft, setFolderNameDraft] = useState("");
  const [dragDraftId, setDragDraftId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const knownIdsRef = useRef<Set<string> | null>(null);
  const [enteringIds, setEnteringIds] = useState<Set<string>>(() => new Set());
  const allCurrentIds = [...drafts, ...folders].map((item) => item.id);
  const newIds =
    knownIdsRef.current === null
      ? []
      : allCurrentIds.filter((id) => !knownIdsRef.current!.has(id));
  const newIdsKey = newIds.join("|");

  useLayoutEffect(() => {
    if (knownIdsRef.current === null) {
      knownIdsRef.current = new Set(allCurrentIds);
      return;
    }
    if (newIds.length === 0) return;
    for (const id of newIds) knownIdsRef.current.add(id);
    setEnteringIds((prev) => {
      const next = new Set(prev);
      for (const id of newIds) next.add(id);
      return next;
    });
  }, [newIdsKey]);

  useEffect(() => {
    if (enteringIds.size === 0) return;
    const timer = window.setTimeout(() => {
      setEnteringIds(new Set());
    }, 30);
    return () => window.clearTimeout(timer);
  }, [enteringIds]);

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

  const row = (item: SidebarItem, icon: IconName, isDraftItem = false) => {
    const confirming = confirmingId === item.id;
    const entering = newIds.includes(item.id) || enteringIds.has(item.id);
    const busy = deletingId === item.id;
    const renaming = isDraftItem && renamingDraftId === item.id;
    // A full page (Drafts, All Canvases, New Canvas) covers the editor, so no canvas row is current.
    const isCurrent = item.active && !pageOpen;
    const commitDraftRename = () => {
      setRenamingDraftId(null);
      const next = draftNameDraft.trim();
      if (next && next !== item.title) onRenameDraft?.(item.id, next);
    };
    return (
      <li
        key={item.id}
        draggable={isDraftItem && !renaming && Boolean(onMoveDraftToFolder)}
        onDragStart={(event) => {
          if (!isDraftItem) return;
          setDragDraftId(item.id);
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", item.id);
        }}
        onDragEnd={() => {
          setDragDraftId(null);
          setDragOverTarget(null);
        }}
        className={[
          "side-row",
          confirming ? "confirming" : "",
          entering ? "entering" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {renaming ? (
          <div className={isCurrent ? "side-item active" : "side-item"}>
            <Icon name={icon} size={15} />
            <input
              className="side-folder-rename"
              value={draftNameDraft}
              autoFocus
              aria-label="Canvas name"
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setDraftNameDraft(e.target.value)}
              onBlur={commitDraftRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitDraftRename();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setRenamingDraftId(null);
                }
              }}
            />
          </div>
        ) : (
        <button
          type="button"
          className={isCurrent ? "side-item active" : "side-item"}
          aria-current={isCurrent ? "true" : undefined}
          onClick={() => {
            if (confirming) setConfirmingId(null);
            onOpen(item.id);
          }}
          onDoubleClick={(e) => {
            if (!isDraftItem || !onRenameDraft) return;
            e.preventDefault();
            setConfirmingId(null);
            setRenamingDraftId(item.id);
            setDraftNameDraft(item.title);
          }}
        >
          <Icon name={icon} size={15} />
          <span className="side-title">{item.title}</span>
          {item.running && <span className="tab-dot live" aria-label="Sedang berjalan" />}
        </button>
        )}
        {renaming ? null : confirming ? (
          <div className="side-confirm" role="group" aria-label={`Konfirmasi hapus ${item.title}`}>
            <button
              type="button"
              className="side-confirm-btn cancel"
              aria-label="Batal"
              data-tooltip="Batal"
              disabled={busy}
              onClick={() => setConfirmingId(null)}
            >
              <Icon name="x" size={14} />
            </button>
            <button
              type="button"
              className="side-confirm-btn danger"
              aria-label={item.external ? "Lepas" : "Hapus"}
              data-tooltip={item.external ? "Lepas" : "Hapus"}
              disabled={busy}
              onClick={() => void confirmDelete(item.id)}
            >
              <Icon name={item.external ? "check" : "trash"} size={14} />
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

  const toggleFolder = (folderId: string) => {
    setCollapsedFolders((prev) => ({ ...prev, [folderId]: !prev[folderId] }));
  };

  const commitFolderRename = () => {
    if (!renamingFolderId) return;
    const targetId = renamingFolderId;
    const next = folderNameDraft.trim();
    setRenamingFolderId(null);
    if (next && onRenameDraftFolder) onRenameDraftFolder(targetId, next);
  };

  const folderIds = new Set(draftFolders.map((f) => f.id));
  const folderChildren = (parentId: string | null) =>
    draftFolders
      .filter((f) => (f.parentId ?? null) === parentId)
      .sort((a, b) => a.name.localeCompare(b.name));

  const folderHasMatch = (folderId: string): boolean => {
    if (term === "") return true;
    const folder = draftFolders.find((f) => f.id === folderId);
    if (folder?.name.toLowerCase().includes(term)) return true;
    if (visibleDrafts.some((d) => d.folderId === folderId)) return true;
    return folderChildren(folderId).some((sub) => folderHasMatch(sub.id));
  };

  const renderDraftFolder = (folder: DraftFolder, depth: 0 | 1) => {
    if (!folderHasMatch(folder.id)) return null;
    const isCollapsed = term === "" && Boolean(collapsedFolders[folder.id]);
    const subFolders = depth === 0 ? folderChildren(folder.id) : [];
    const childDrafts = visibleDrafts.filter((d) => d.folderId === folder.id);
    const isDropTarget = dragDraftId !== null && dragOverTarget === folder.id;

    return (
      <div
        key={folder.id}
        className={isDropTarget ? "side-folder-group drop-target" : "side-folder-group"}
        onDragOver={(e) => {
          if (!dragDraftId) return;
          e.preventDefault();
          e.stopPropagation();
          setDragOverTarget(folder.id);
        }}
        onDragLeave={() => {
          if (dragOverTarget === folder.id) setDragOverTarget(null);
        }}
        onDrop={(e) => {
          if (!dragDraftId) return;
          e.preventDefault();
          e.stopPropagation();
          onMoveDraftToFolder?.(dragDraftId, folder.id);
          setCollapsedFolders((prev) => ({ ...prev, [folder.id]: false }));
          setDragDraftId(null);
          setDragOverTarget(null);
        }}
      >
        <div className="side-folder-row">
          <button
            type="button"
            className={draftsHubFolderId === folder.id ? "side-folder-btn active" : "side-folder-btn"}
            aria-current={draftsHubFolderId === folder.id ? "page" : undefined}
            onClick={() => {
              if (onOpenDrafts) {
                setCollapsedFolders((prev) => ({ ...prev, [folder.id]: false }));
                onOpenDrafts(folder.id);
              } else {
                toggleFolder(folder.id);
              }
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setRenamingFolderId(folder.id);
              setFolderNameDraft(folder.name);
            }}
          >
            <span
              className="side-folder-chev"
              role="button"
              aria-label={isCollapsed ? "Expand folder" : "Collapse folder"}
              onClick={(e) => {
                e.stopPropagation();
                toggleFolder(folder.id);
              }}
            >
              <Icon name={isCollapsed ? "chevronRight" : "chevronDown"} size={12} />
            </span>
            <Icon name="folder" size={14} />
            {renamingFolderId === folder.id ? (
              <input
                className="side-folder-rename"
                value={folderNameDraft}
                autoFocus
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setFolderNameDraft(e.target.value)}
                onBlur={commitFolderRename}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitFolderRename();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setRenamingFolderId(null);
                  }
                }}
              />
            ) : (
              <span className="side-title">{folder.name}</span>
            )}
          </button>
        </div>
        {!isCollapsed && (subFolders.length > 0 || childDrafts.length > 0) && (
          <div className="side-folder-children">
            {subFolders.map((sub) => renderDraftFolder(sub, 1))}
            {childDrafts.length > 0 && (
              <ul className="side-list">
                {childDrafts.map((item) => row(item, "file", true))}
              </ul>
            )}
          </div>
        )}
      </div>
    );
  };

  const rootDrafts = visibleDrafts.filter((d) => !d.folderId || !folderIds.has(d.folderId));
  const rootDraftFolders = folderChildren(null);
  // Sidebar shows at most DRAFT_LIMIT top-level drafts entries; the rest live on the Drafts page.
  const DRAFT_LIMIT = 5;
  const shownDraftFolders = term === "" ? rootDraftFolders.slice(0, DRAFT_LIMIT) : rootDraftFolders;
  const shownRootDrafts =
    term === "" ? rootDrafts.slice(0, Math.max(0, DRAFT_LIMIT - shownDraftFolders.length)) : rootDrafts;
  const hiddenDraftCount =
    rootDraftFolders.length + rootDrafts.length - shownDraftFolders.length - shownRootDrafts.length;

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
            data-tooltip="New draft canvas"
            aria-label="New draft canvas"
            tabIndex={collapsed ? 0 : -1}
            onClick={() => onNewDraft(null)}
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
        <div className="sidebar-head">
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

          {(onAllCanvases || onNewCanvas) && (
            <div className="side-quick-nav">
              {onAllCanvases && (
                <button
                  type="button"
                  className={allCanvasesActive ? "side-quick-btn active" : "side-quick-btn"}
                  aria-current={allCanvasesActive ? "page" : undefined}
                  tabIndex={collapsed ? -1 : 0}
                  onClick={onAllCanvases}
                >
                  <Icon name="layout" size={14} />
                  <span>All Canvases</span>
                </button>
              )}
              {onNewCanvas && (
                <button
                  type="button"
                  className={newCanvasActive ? "side-quick-btn active" : "side-quick-btn"}
                  aria-current={newCanvasActive ? "page" : undefined}
                  tabIndex={collapsed ? -1 : 0}
                  onClick={onNewCanvas}
                >
                  <Icon name="plus" size={14} />
                  <span>New Canvas</span>
                </button>
              )}
            </div>
          )}
        </div>
        <div className="sidebar-body">
          <div
            className={dragDraftId && dragOverTarget === "__root__" ? "side-label side-label-row drop-target" : "side-label side-label-row"}
            onDragOver={(e) => {
              if (!dragDraftId) return;
              e.preventDefault();
              setDragOverTarget("__root__");
            }}
            onDragLeave={() => {
              if (dragOverTarget === "__root__") setDragOverTarget(null);
            }}
            onDrop={(e) => {
              if (!dragDraftId) return;
              e.preventDefault();
              onMoveDraftToFolder?.(dragDraftId, null);
              setDragDraftId(null);
              setDragOverTarget(null);
            }}
          >
            {onOpenDrafts ? (
              <button
                type="button"
                className={draftsHubFolderId === null ? "side-label-link active" : "side-label-link"}
                aria-current={draftsHubFolderId === null ? "page" : undefined}
                tabIndex={collapsed ? -1 : 0}
                onClick={() => onOpenDrafts(null)}
              >
                Drafts
              </button>
            ) : (
              <span>Drafts</span>
            )}
            {onOpenDrafts && (
              <button
                type="button"
                className="icon-btn small"
                aria-label="Open Drafts"
                data-tooltip="Open Drafts"
                data-tooltip-align="right"
                tabIndex={collapsed ? -1 : 0}
                onClick={() => onOpenDrafts(null)}
              >
                <Icon name="arrowRight" size={14} />
              </button>
            )}
          </div>
          {shownDraftFolders.map((folder) => renderDraftFolder(folder, 0))}
          <ul className="side-list">
            {shownRootDrafts.map((item) => row(item, "file", true))}
            {visibleDrafts.length === 0 && rootDraftFolders.length === 0 && (
              <li className="side-empty">No drafts yet.</li>
            )}
          </ul>
          {onOpenDrafts && term === "" && (rootDraftFolders.length > 0 || rootDrafts.length > 0) && (
            <button
              type="button"
              className="side-view-all"
              tabIndex={collapsed ? -1 : 0}
              onClick={() => onOpenDrafts(null)}
            >
              <span>View all drafts</span>
              {hiddenDraftCount > 0 && <span className="side-view-all-count">+{hiddenDraftCount}</span>}
              <Icon name="arrowRight" size={13} />
            </button>
          )}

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
                        className={!pageOpen && mode === "concepts" ? "side-submode active" : "side-submode"}
                        onClick={() => onOpenProjectMode(item.id, "concepts")}
                      >
                        <Icon name="frame" size={13} />
                        <span>Canvases</span>
                      </button>
                      <button
                        type="button"
                        className={!pageOpen && mode === "repo" ? "side-submode active" : "side-submode"}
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
