import { useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { canvasHubList } from "../agent";
import { Icon } from "../icons";
import { useLang } from "../i18n";
import type { DraftFolder, Project } from "../workspace/store";
import { FolderCardFace, canvasCountLabel, formatRelativeTime, renderThumbContent, useBackspaceUp } from "./CanvasHub";

const MAX_FOLDER_DEPTH = 2;
const ROOT_DROP = "drop:__root__";

interface DraftsHubProps {
  drafts: Project[];
  folders: DraftFolder[];
  /** The folder being browsed; null is the Drafts root. */
  folderId: string | null;
  activeProjectId: string | null;
  onFolderChange: (folderId: string | null) => void;
  onOpenDraft: (projectId: string) => void;
  onNewDraft: (folderId: string | null) => void;
  onCreateFolder: (name: string, parentId: string | null) => string | null;
  onRenameFolder: (id: string, name: string) => void;
  onDeleteFolder: (id: string) => void;
  onMoveDraft: (draftId: string, folderId: string | null) => void;
}

interface DraftPreview {
  pageCount: number;
  htmls: string[];
}

function DroppableCrumb({
  dropId,
  label,
  active,
  canDrop,
  onClick,
}: {
  dropId: string;
  label: string;
  active: boolean;
  canDrop: boolean;
  onClick: () => void;
}) {
  const { isOver, setNodeRef } = useDroppable({ id: dropId, disabled: !canDrop });
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={["ch-crumb-btn", active ? "active" : "", isOver && canDrop ? "drop-over" : ""]
        .filter(Boolean)
        .join(" ")}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function FolderCard({
  folder,
  updatedAt,
  count,
  isRenaming,
  renameDraft,
  onRenameDraftChange,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onBrowse,
  onDelete,
  tr,
}: {
  folder: DraftFolder;
  updatedAt: number;
  count: number;
  isRenaming: boolean;
  renameDraft: string;
  onRenameDraftChange: (v: string) => void;
  onStartRename: () => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onBrowse: () => void;
  onDelete: () => void;
  tr: (en: string, id: string) => string;
}) {
  const { isOver, setNodeRef } = useDroppable({ id: `drop:${folder.id}` });
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [menuOpen]);
  const title = isRenaming ? (
    <input
      type="text"
      className="ch-rename-input"
      autoFocus
      value={renameDraft}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => onRenameDraftChange(e.target.value)}
      onBlur={onCommitRename}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          onCommitRename();
        } else if (e.key === "Escape") {
          e.preventDefault();
          onCancelRename();
        }
      }}
    />
  ) : (
    <div
      className="ch-card-title"
      onDoubleClick={(e) => {
        e.stopPropagation();
        onStartRename();
      }}
    >
      {folder.name}
    </div>
  );
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={["ch-card ch-folder-card dh-folder-card", isOver ? "drop-over" : "", menuOpen ? "menu-open" : ""]
        .filter(Boolean)
        .join(" ")}
      onClick={() => {
        if (!isRenaming && !menuOpen) onBrowse();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
    >
      <FolderCardFace title={title} sub={formatRelativeTime(updatedAt, tr)} count={canvasCountLabel(count)} />
      <span
        className="dh-card-more"
        role="button"
        tabIndex={0}
        aria-label="Folder options"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }
        }}
      >
        <Icon name="moreH" size={16} />
      </span>
      {menuOpen && (
        <div
          ref={menuRef}
          className="dh-card-menu"
          role="menu"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span
            role="menuitem"
            tabIndex={0}
            className="dh-menu-item"
            onClick={() => {
              setMenuOpen(false);
              onStartRename();
            }}
          >
            <Icon name="edit" size={13} />
            Rename
          </span>
          <span
            role="menuitem"
            tabIndex={0}
            className="dh-menu-item danger"
            onClick={() => {
              setMenuOpen(false);
              onDelete();
            }}
          >
            <Icon name="trash" size={13} />
            Delete folder
          </span>
          <span className="dh-menu-note">Canvases inside are kept</span>
        </div>
      )}
    </button>
  );
}

function DraftCard({
  draft,
  preview,
  isActive,
  onOpen,
  tr,
}: {
  draft: Project;
  preview?: DraftPreview;
  isActive: boolean;
  onOpen: () => void;
  tr: (en: string, id: string) => string;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `drag:${draft.id}`,
    data: { draft },
  });
  const pages = preview?.pageCount ?? 0;
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={["ch-card ch-project-card", isActive ? "active" : "", isDragging ? "dragging-slot" : ""]
        .filter(Boolean)
        .join(" ")}
      onClick={onOpen}
      {...attributes}
      {...listeners}
    >
      <DraftCardBody draft={draft} pages={pages} htmls={preview?.htmls ?? []} tr={tr} />
    </button>
  );
}

function DraftCardBody({
  draft,
  pages,
  htmls,
  tr,
}: {
  draft: Project;
  pages: number;
  htmls: string[];
  tr: (en: string, id: string) => string;
}) {
  return (
    <>
      <div className="ch-card-thumb">{renderThumbContent(htmls, draft.title)}</div>
      <div className="ch-card-foot">
        <div className="ch-card-meta">
          <span>{tr(`${pages} ${pages === 1 ? "page" : "pages"}`, `${pages} halaman`)}</span>
          <span>{formatRelativeTime(draft.updatedAt, tr)}</span>
        </div>
        <div className="ch-card-title">{draft.title}</div>
      </div>
    </>
  );
}

/** Drafts home: the same folder-and-canvas browser as a project's Canvases, backed by the app store. */
export function DraftsHub({
  drafts,
  folders,
  folderId,
  activeProjectId,
  onFolderChange,
  onOpenDraft,
  onNewDraft,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveDraft,
}: DraftsHubProps) {
  const { tr } = useLang();
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [previews, setPreviews] = useState<Record<string, DraftPreview>>({});
  const [dragging, setDragging] = useState<Project | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const byId = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const current = folderId ? byId.get(folderId) ?? null : null;
  const currentId = current?.id ?? null;

  const breadcrumbs = useMemo(() => {
    const chain: DraftFolder[] = [];
    let cur = current;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) ?? null : null;
    }
    return [{ id: null as string | null, label: "Drafts" }, ...chain.map((f) => ({ id: f.id as string | null, label: f.name }))];
  }, [current, byId]);

  const depth = breadcrumbs.length - 1;
  const parentId = depth > 0 ? breadcrumbs[depth - 1].id : undefined;
  const goUp = useMemo(
    () => (parentId === undefined ? null : () => onFolderChange(parentId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parentId],
  );
  useBackspaceUp(goUp);
  const canCreateFolder = depth < MAX_FOLDER_DEPTH;

  const childFolders = useMemo(
    () => folders.filter((f) => (f.parentId ?? null) === currentId).sort((a, b) => a.name.localeCompare(b.name)),
    [folders, currentId],
  );

  const inFolder = (d: Project) => (d.folderId && byId.has(d.folderId) ? d.folderId : null);
  const childDrafts = useMemo(
    () => drafts.filter((d) => inFolder(d) === currentId).sort((a, b) => b.updatedAt - a.updatedAt),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drafts, currentId, byId],
  );

  /** Every folder id under (and including) `id`. */
  const subtree = (id: string): Set<string> => {
    const out = new Set<string>([id]);
    for (const f of folders) if (f.parentId === id) for (const x of subtree(f.id)) out.add(x);
    return out;
  };
  const folderStats = (id: string) => {
    const ids = subtree(id);
    const inside = drafts.filter((d) => d.folderId && ids.has(d.folderId));
    const created = byId.get(id)?.createdAt ?? 0;
    return { count: inside.length, updatedAt: Math.max(created, ...inside.map((d) => d.updatedAt)) };
  };

  const q = query.trim().toLowerCase();
  const visibleFolders = q ? childFolders.filter((f) => f.name.toLowerCase().includes(q)) : childFolders;
  const visibleDrafts = q ? childDrafts.filter((d) => d.title.toLowerCase().includes(q)) : childDrafts;

  const previewKey = childDrafts.map((d) => `${d.dir}:${d.updatedAt}`).join("|");
  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      childDrafts.map(async (d): Promise<[string, DraftPreview]> => {
        try {
          const res = await canvasHubList(d.dir);
          const htmls =
            res.rootPreviewHtmls.length > 0 ? res.rootPreviewHtmls : res.entries.flatMap((e) => e.previewHtmls);
          return [d.id, { pageCount: res.rootPageCount, htmls: htmls.slice(0, 3) }];
        } catch {
          return [d.id, { pageCount: 0, htmls: [] }];
        }
      }),
    ).then((rows) => {
      if (cancelled) return;
      setPreviews((prev) => {
        const next = { ...prev };
        for (const [id, p] of rows) next[id] = p;
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  const handleNewFolder = () => {
    if (!canCreateFolder) return;
    const taken = new Set(childFolders.map((f) => f.name.toLowerCase()));
    let name = "Folder 01";
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `Folder ${String(i).padStart(2, "0")}`;
    const id = onCreateFolder(name, currentId);
    if (id) {
      setRenamingId(id);
      setRenameDraft(name);
    }
  };

  const commitRename = () => {
    const id = renamingId;
    setRenamingId(null);
    const next = renameDraft.trim();
    const folder = id ? byId.get(id) : undefined;
    if (!id || !folder || !next || next === folder.name) return;
    onRenameFolder(id, next);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const draft = (event.active.data.current as { draft?: Project } | undefined)?.draft;
    setDragging(null);
    if (!draft || !event.over) return;
    const overId = String(event.over.id);
    const target = overId === ROOT_DROP ? null : overId.startsWith("drop:") ? overId.slice(5) : undefined;
    if (target === undefined || target === inFolder(draft)) return;
    onMoveDraft(draft.id, target);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={(e: DragStartEvent) =>
        setDragging((e.active.data.current as { draft?: Project } | undefined)?.draft ?? null)
      }
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDragging(null)}
    >
      <div className="dh-page">
      <div className="ch-shell">
        <header className="ch-head">
          <div className="ch-crumbs">
            {goUp && (
              <button type="button" className="ch-back-btn" aria-label="Back" data-tooltip="Back" onClick={goUp}>
                <Icon name="arrowLeft" size={14} />
              </button>
            )}
            {breadcrumbs.map((crumb, idx) => (
              <span key={crumb.id ?? "root"} className="ch-crumb-item">
                {idx > 0 && <span className="ch-crumb-sep">/</span>}
                <DroppableCrumb
                  dropId={crumb.id ? `drop:${crumb.id}` : ROOT_DROP}
                  label={crumb.label}
                  active={idx === breadcrumbs.length - 1}
                  canDrop={dragging !== null && crumb.id !== currentId}
                  onClick={() => onFolderChange(crumb.id)}
                />
              </span>
            ))}
          </div>
          <div className="ch-actions">
            {searchOpen ? (
              <label className="ch-search-box">
                <Icon name="search" size={13} />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  placeholder="Search drafts..."
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setQuery("");
                      setSearchOpen(false);
                    }
                  }}
                />
              </label>
            ) : (
              <button type="button" className="ch-icon-btn" aria-label="Search" onClick={() => setSearchOpen(true)}>
                <Icon name="search" size={14} />
              </button>
            )}
            {canCreateFolder && (
              <button type="button" className="ch-btn" onClick={handleNewFolder}>
                <Icon name="folder" size={14} />
                <span>New folder</span>
              </button>
            )}
            <button type="button" className="ch-btn primary" onClick={() => onNewDraft(currentId)}>
              <Icon name="plus" size={14} />
              <span>New canvas</span>
            </button>
            <div className="ch-view-seg" role="group" aria-label="Layout">
              <button
                type="button"
                className={layout === "grid" ? "ch-seg-btn active" : "ch-seg-btn"}
                aria-label="Grid"
                onClick={() => setLayout("grid")}
              >
                <Icon name="layout" size={13} />
              </button>
              <button
                type="button"
                className={layout === "list" ? "ch-seg-btn active" : "ch-seg-btn"}
                aria-label="List"
                onClick={() => setLayout("list")}
              >
                <Icon name="menu" size={13} />
              </button>
            </div>
          </div>
        </header>

        <div className={layout === "grid" ? "ch-grid" : "ch-list"}>
          {visibleFolders.map((folder) => {
            const stats = folderStats(folder.id);
            return (
              <FolderCard
                key={folder.id}
                folder={folder}
                updatedAt={stats.updatedAt}
                count={stats.count}
                isRenaming={renamingId === folder.id}
                renameDraft={renameDraft}
                onRenameDraftChange={setRenameDraft}
                onStartRename={() => {
                  setRenamingId(folder.id);
                  setRenameDraft(folder.name);
                }}
                onCommitRename={commitRename}
                onCancelRename={() => setRenamingId(null)}
                onBrowse={() => onFolderChange(folder.id)}
                onDelete={() => onDeleteFolder(folder.id)}
                tr={tr}
              />
            );
          })}
          {visibleDrafts.map((draft) => (
            <DraftCard
              key={draft.id}
              draft={draft}
              preview={previews[draft.id]}
              isActive={activeProjectId === draft.id}
              onOpen={() => onOpenDraft(draft.id)}
              tr={tr}
            />
          ))}
          {visibleFolders.length === 0 && visibleDrafts.length === 0 && (
            <div className="ch-empty">
              {q
                ? "No drafts match your search."
                : canCreateFolder
                  ? "Nothing here yet. Click New folder or New canvas."
                  : "Nothing here yet. Click New canvas."}
            </div>
          )}
        </div>
      </div>
      </div>

      <DragOverlay dropAnimation={null}>
        {dragging ? (
          <div className="ch-card ch-project-card drag-ghost">
            <DraftCardBody
              draft={dragging}
              pages={previews[dragging.id]?.pageCount ?? 0}
              htmls={previews[dragging.id]?.htmls ?? []}
              tr={tr}
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
