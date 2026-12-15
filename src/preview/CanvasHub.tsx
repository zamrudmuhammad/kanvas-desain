import { useEffect, useMemo, useState, type ReactNode } from "react";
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
import { canvasHubCreate, canvasHubList, canvasHubMove, canvasHubRename, type CanvasHubEntry } from "../agent";
import { Icon } from "../icons";
import { useLang } from "../i18n";
import { PageCardThumb } from "./PageCardThumb";

interface CanvasHubProps {
  rootDir: string;
  /** Folder to start browsing in (defaults to rootDir). */
  initialDir?: string;
  activeDir: string;
  onOpenProject: (dir: string) => void;
  onMoveProject?: (fromDir: string, toDir: string) => void;
}

export function formatRelativeTime(ms: number, tr: (en: string, id: string) => string): string {
  if (!ms) return "";
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60000);
  if (mins < 2) return tr("just now", "baru saja");
  if (mins < 60) return tr(`${mins} mins ago`, `${mins} menit lalu`);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return tr(`${hours} ${hours === 1 ? "hour" : "hours"} ago`, `${hours} jam lalu`);
  const days = Math.floor(hours / 24);
  return tr(`${days} ${days === 1 ? "day" : "days"} ago`, `${days} hari lalu`);
}

function DroppableCrumb({
  dir,
  label,
  active,
  canDrop,
  onClick,
}: {
  dir: string;
  label: string;
  active: boolean;
  canDrop: boolean;
  onClick: () => void;
}) {
  const { isOver, setNodeRef } = useDroppable({ id: `drop:${dir}`, disabled: !canDrop });
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={[
        "ch-crumb-btn",
        active ? "active" : "",
        isOver && canDrop ? "drop-over" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function nextDefaultFolderName(entries: CanvasHubEntry[]): string {
  const taken = new Set(entries.map((e) => e.name.toLowerCase()));
  for (let i = 1; i <= 99; i++) {
    const candidate = `Folder ${String(i).padStart(2, "0")}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `Folder ${Date.now().toString(36).slice(-4)}`;
}

export function renderThumbContent(htmls: string[], name: string) {
  if (htmls.length > 0) {
    return (
      <div className="ch-artboard-row">
        {htmls.map((html, idx) => (
          <div key={`${name}-${idx}`} className="ch-artboard-mini">
            <PageCardThumb html={html} width={440} height={760} cardW={62} liveHtml interactive={false} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="ch-paper-stack" aria-hidden="true">
      <span className="ch-paper-sheet back" />
      <span className="ch-paper-sheet mid" />
      <span className="ch-paper-sheet top">
        <span className="ch-skel-bar short" />
        <span className="ch-skel-block" />
        <span className="ch-skel-bar" />
      </span>
    </div>
  );
}

export const FOLDER_BACK_PATH =
  "M0 16 C0 7.2 7.2 0 16 0 H74 C82 0 88 4 93 10 L101 18 C105 22 110 24 116 24 H224 C232.8 24 240 31.2 240 40 V144 C240 152.8 232.8 160 224 160 H16 C7.2 160 0 152.8 0 144 Z";

/** The folder illustration (back tab, paper, front flap) shared by project and draft folder cards. */
export function FolderCardFace({
  title,
  sub,
  count,
}: {
  title: ReactNode;
  sub: string;
  count: string;
}) {
  return (
    <>
      <div className="ch-folder-back" aria-hidden="true">
        <svg className="ch-folder-back-svg" viewBox="0 0 240 160" preserveAspectRatio="none">
          <path d={FOLDER_BACK_PATH} />
        </svg>
      </div>
      <span className="ch-folder-paper" aria-hidden="true" />
      <div className="ch-folder-front">
        <div className="ch-folder-front-top">
          {title}
          <div className="ch-folder-sub">{sub}</div>
        </div>
        <div className="ch-folder-count">{count}</div>
      </div>
    </>
  );
}

/** Backspace (outside text fields) goes up one folder level. */
export function useBackspaceUp(onUp: (() => void) | null) {
  useEffect(() => {
    if (!onUp) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Backspace" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      e.preventDefault();
      onUp();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onUp]);
}

export function canvasCountLabel(n: number): string {
  return n > 0 ? `${n} ${n === 1 ? "canvas" : "canvases"}` : "Empty folder";
}

function HubEntryCard({
  entry,
  isActive,
  isRenaming,
  renameDraft,
  onRenameDraftChange,
  onStartRename,
  onCommitRename,
  onCancelRename,
  tr,
  onOpen,
  onBrowse,
}: {
  entry: CanvasHubEntry;
  isActive: boolean;
  isRenaming: boolean;
  renameDraft: string;
  onRenameDraftChange: (val: string) => void;
  onStartRename: (entry: CanvasHubEntry) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  tr: (en: string, id: string) => string;
  onOpen: (dir: string) => void;
  onBrowse: (dir: string) => void;
}) {
  const { attributes, listeners, setNodeRef: setDragRef, isDragging } = useDraggable({
    id: `drag:${entry.dir}`,
    data: { entry },
    disabled: isRenaming,
  });
  const { isOver, setNodeRef: setDropRef } = useDroppable({
    id: `drop:${entry.dir}`,
    disabled: entry.kind !== "folder",
  });

  const setRef = (node: HTMLButtonElement | null) => {
    setDragRef(node);
    if (entry.kind === "folder") setDropRef(node);
  };

  const renderTitle = () =>
    isRenaming ? (
      <input
        type="text"
        className="ch-rename-input"
        autoFocus
        value={renameDraft}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onChange={(e) => onRenameDraftChange(e.target.value)}
        onBlur={() => onCommitRename()}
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
          onStartRename(entry);
        }}
      >
        {entry.name}
      </div>
    );

  if (entry.kind === "folder") {
    return (
      <button
        ref={setRef}
        type="button"
        className={[
          "ch-card ch-folder-card",
          isDragging ? "dragging-slot" : "",
          isOver && !isDragging ? "drop-over" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        onClick={() => {
          if (!isRenaming) onBrowse(entry.dir);
        }}
        {...attributes}
        {...listeners}
      >
        <FolderCardFace
          title={renderTitle()}
          sub={formatRelativeTime(entry.updatedAt, tr)}
          count={canvasCountLabel(entry.childCount)}
        />
      </button>
    );
  }

  return (
    <button
      ref={setRef}
      type="button"
      className={[
        "ch-card ch-project-card",
        isActive ? "active" : "",
        isDragging ? "dragging-slot" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={() => {
        if (!isRenaming) onOpen(entry.dir);
      }}
      {...attributes}
      {...listeners}
    >
      <div className="ch-card-thumb">
        {renderThumbContent(entry.previewHtmls, entry.name)}
      </div>
      <div className="ch-card-foot">
        <div className="ch-card-meta">
          <span>{tr(`${entry.pageCount} ${entry.pageCount === 1 ? "page" : "pages"}`, `${entry.pageCount} halaman`)}</span>
          <span>{formatRelativeTime(entry.updatedAt, tr)}</span>
        </div>
        {renderTitle()}
      </div>
    </button>
  );
}

export function CanvasHub({ rootDir, initialDir, activeDir, onOpenProject, onMoveProject }: CanvasHubProps) {
  const { tr } = useLang();
  const startDir = initialDir && initialDir.startsWith(rootDir) ? initialDir : rootDir;
  const [browseDir, setBrowseDir] = useState(startDir);
  const [entries, setEntries] = useState<CanvasHubEntry[]>([]);
  const [rootPageCount, setRootPageCount] = useState(0);
  const [rootPreviewHtmls, setRootPreviewHtmls] = useState<string[]>([]);
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<"project" | null>(null);
  const [draftName, setDraftName] = useState("");
  const [renamingDir, setRenamingDir] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [activeDrag, setActiveDrag] = useState<CanvasHubEntry | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  useEffect(() => {
    setBrowseDir(startDir);
  }, [startDir]);

  const reload = async (dir: string) => {
    try {
      const res = await canvasHubList(dir);
      setEntries(res.entries);
      setRootPageCount(res.rootPageCount);
      setRootPreviewHtmls(res.rootPreviewHtmls);
    } catch {
      setEntries([]);
      setRootPageCount(0);
      setRootPreviewHtmls([]);
    }
  };

  useEffect(() => {
    void reload(browseDir);
  }, [browseDir]);

  const MAX_FOLDER_DEPTH = 2;

  const breadcrumbs = useMemo(() => {
    if (!browseDir.startsWith(rootDir)) return [{ label: "Canvas", dir: rootDir }];
    const rel = browseDir.slice(rootDir.length).replace(/^[\\/]+/, "");
    const parts = rel ? rel.split(/[\\/]/).filter(Boolean) : [];
    const crumbs = [{ label: "Canvas", dir: rootDir }];
    let cur = rootDir;
    for (const part of parts) {
      cur = `${cur}/${part}`;
      crumbs.push({ label: part, dir: cur });
    }
    return crumbs;
  }, [browseDir, rootDir]);

  const folderDepth = Math.max(0, breadcrumbs.length - 1);
  const parentDir = breadcrumbs.length > 1 ? breadcrumbs[breadcrumbs.length - 2].dir : null;
  const goUp = useMemo(() => (parentDir ? () => setBrowseDir(parentDir) : null), [parentDir]);
  useBackspaceUp(goUp);
  const canCreateFolder = folderDepth < MAX_FOLDER_DEPTH;

  const visibleEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, query]);

  const handleQuickCreateFolder = async () => {
    if (!canCreateFolder) return;
    setError(null);
    const name = nextDefaultFolderName(entries);
    try {
      const created = await canvasHubCreate(browseDir, name, "folder");
      await reload(browseDir);
      setRenamingDir(created.dir);
      setRenameDraft(created.name);
    } catch (err) {
      setError(String(err));
    }
  };

  const handleCommitRename = async () => {
    const targetDir = renamingDir;
    if (!targetDir) return;
    const nextName = renameDraft.trim();
    const current = entries.find((e) => e.dir === targetDir);
    setRenamingDir(null);
    if (!nextName || !current || nextName === current.name) return;
    setError(null);
    try {
      const renamed = await canvasHubRename(targetDir, nextName);
      onMoveProject?.(targetDir, renamed.dir);
      await reload(browseDir);
    } catch (err) {
      setError(String(err));
    }
  };

  const handleCreate = async () => {
    if (!creating) return;
    const name = draftName.trim();
    if (!name) return;
    setError(null);
    try {
      const created = await canvasHubCreate(browseDir, name, creating);
      setCreating(null);
      setDraftName("");
      await reload(browseDir);
      if (created.kind === "project") {
        onOpenProject(created.dir);
      } else {
        setBrowseDir(created.dir);
      }
    } catch (err) {
      setError(String(err));
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    const dragged = (active.data.current as { entry?: CanvasHubEntry } | undefined)?.entry;
    setActiveDrag(null);
    if (!dragged || !over) return;
    const overId = String(over.id);
    if (!overId.startsWith("drop:")) return;
    const targetParentDir = overId.slice("drop:".length);
    if (!targetParentDir || targetParentDir === dragged.dir) return;
    if (dragged.kind === "folder" && targetParentDir.startsWith(rootDir)) {
      const targetRel = targetParentDir.slice(rootDir.length).replace(/^[\\/]+/, "");
      const targetDepth = targetRel ? targetRel.split(/[\\/]/).filter(Boolean).length : 0;
      if (targetDepth >= MAX_FOLDER_DEPTH) {
        setError(tr("Maximum 2 subfolder levels supported.", "Maksimal 2 level subfolder."));
        return;
      }
    }
    setError(null);
    try {
      const moved = await canvasHubMove(dragged.dir, targetParentDir);
      onMoveProject?.(dragged.dir, moved.dir);
      await reload(browseDir);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={(event: DragStartEvent) => {
        const dragged = (event.active.data.current as { entry?: CanvasHubEntry } | undefined)?.entry ?? null;
        setActiveDrag(dragged);
      }}
      onDragEnd={(event) => void handleDragEnd(event)}
      onDragCancel={() => setActiveDrag(null)}
    >
      <div className="ch-shell">
        <header className="ch-head">
          <div className="ch-crumbs">
            {goUp && (
              <button type="button" className="ch-back-btn" aria-label="Back" data-tooltip="Back" onClick={goUp}>
                <Icon name="arrowLeft" size={14} />
              </button>
            )}
            {breadcrumbs.map((crumb, idx) => (
              <span key={crumb.dir} className="ch-crumb-item">
                {idx > 0 && <span className="ch-crumb-sep">/</span>}
                <DroppableCrumb
                  dir={crumb.dir}
                  label={crumb.label}
                  active={idx === breadcrumbs.length - 1}
                  canDrop={activeDrag !== null && crumb.dir !== browseDir}
                  onClick={() => setBrowseDir(crumb.dir)}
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
                  placeholder={tr("Search canvas...", "Cari canvas...")}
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
              <button
                type="button"
                className="ch-icon-btn"
                aria-label={tr("Search", "Cari")}
                onClick={() => setSearchOpen(true)}
              >
                <Icon name="search" size={14} />
              </button>
            )}
            {canCreateFolder && (
              <button
                type="button"
                className="ch-btn"
                onClick={() => void handleQuickCreateFolder()}
              >
                <Icon name="folder" size={14} />
                <span>{tr("New folder", "New folder")}</span>
              </button>
            )}
            <button
              type="button"
              className="ch-btn primary"
              onClick={() => {
                setCreating("project");
                setDraftName("");
                setError(null);
              }}
            >
              <Icon name="plus" size={14} />
              <span>{tr("New canvas", "New canvas")}</span>
            </button>
            <div className="ch-view-seg" role="group" aria-label={tr("Layout", "Tata letak")}>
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

        {error && !creating && <div className="ch-err-banner">{error}</div>}

        {creating && (
          <form
            className="ch-create-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreate();
            }}
          >
            <Icon name="frame" size={14} />
            <input
              type="text"
              autoFocus
              value={draftName}
              placeholder={tr("Canvas name (e.g. Bulan App, Promo Deck)...", "Canvas name (e.g. Bulan App, Promo Deck)...")}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setCreating(null);
              }}
            />
            {error && <span className="ch-create-err">{error}</span>}
            <button type="button" className="ch-btn" onClick={() => setCreating(null)}>
              {tr("Cancel", "Batal")}
            </button>
            <button type="submit" className="ch-btn primary" disabled={!draftName.trim()}>
              {tr("Create", "Buat")}
            </button>
          </form>
        )}

        <div className={layout === "grid" ? "ch-grid" : "ch-list"}>
          {browseDir === rootDir && rootPageCount > 0 && !query.trim() && (
            <button
              type="button"
              className={activeDir === rootDir ? "ch-card ch-project-card active" : "ch-card ch-project-card"}
              onClick={() => onOpenProject(rootDir)}
            >
              <div className="ch-card-thumb">
                {renderThumbContent(rootPreviewHtmls, "Root Canvas")}
              </div>
              <div className="ch-card-foot">
                <div className="ch-card-meta">
                  <span>{tr(`${rootPageCount} ${rootPageCount === 1 ? "page" : "pages"}`, `${rootPageCount} halaman`)}</span>
                  <span>{tr("Root _canvas", "Root _canvas")}</span>
                </div>
                <div className="ch-card-title">{tr("Root Canvas", "Root Canvas")}</div>
              </div>
            </button>
          )}

          {visibleEntries.map((entry) => (
            <HubEntryCard
              key={entry.dir}
              entry={entry}
              isActive={activeDir === entry.dir}
              isRenaming={renamingDir === entry.dir}
              renameDraft={renameDraft}
              onRenameDraftChange={setRenameDraft}
              onStartRename={(item) => {
                setRenamingDir(item.dir);
                setRenameDraft(item.name);
              }}
              onCommitRename={() => void handleCommitRename()}
              onCancelRename={() => setRenamingDir(null)}
              tr={tr}
              onOpen={onOpenProject}
              onBrowse={(dir) => setBrowseDir(dir)}
            />
          ))}

          {visibleEntries.length === 0 && !(browseDir === rootDir && rootPageCount > 0) && (
            <div className="ch-empty">
              {canCreateFolder
                ? tr("No folders or canvas projects here yet. Click + New folder or + New canvas.", "Belum ada folder atau project canvas di sini. Klik + Folder baru atau + Canvas baru.")
                : tr("No canvas projects here yet. Click + New canvas.", "Belum ada project canvas di sini. Klik + Canvas baru.")}
            </div>
          )}
        </div>
      </div>

      <DragOverlay dropAnimation={null}>
        {activeDrag ? (
          activeDrag.kind === "folder" ? (
            <div className="ch-card ch-folder-card drag-ghost">
              <FolderCardFace
                title={<div className="ch-card-title">{activeDrag.name}</div>}
                sub={formatRelativeTime(activeDrag.updatedAt, tr)}
                count={canvasCountLabel(activeDrag.childCount)}
              />
            </div>
          ) : (
            <div className="ch-card ch-project-card drag-ghost">
              <div className="ch-card-thumb">
                {renderThumbContent(activeDrag.previewHtmls, activeDrag.name)}
              </div>
              <div className="ch-card-foot">
                <div className="ch-card-meta">
                  <span>{tr(`${activeDrag.pageCount} ${activeDrag.pageCount === 1 ? "page" : "pages"}`, `${activeDrag.pageCount} halaman`)}</span>
                  <span>{formatRelativeTime(activeDrag.updatedAt, tr)}</span>
                </div>
                <div className="ch-card-title">{activeDrag.name}</div>
              </div>
            </div>
          )
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
