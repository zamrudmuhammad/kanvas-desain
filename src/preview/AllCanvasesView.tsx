import { useEffect, useState } from "react";
import { canvasHubList, type CanvasHubEntry } from "../agent";
import { Icon } from "../icons";
import { useLang } from "../i18n";
import type { DraftFolder, Project } from "../workspace/store";
import { FolderCardFace, canvasCountLabel, formatRelativeTime } from "./CanvasHub";

type CanvasFilter = "all" | "drafts" | "projects";

interface CanvasCardItem {
  id: string;
  projectId: string;
  source: "draft" | "folder";
  name: string;
  folderInfo: string;
  dir: string;
  pageCount: number;
  updatedAt: number;
  previewHtmls: string[];
}

/** A folder shown on All Canvases; clicking it jumps to the page that owns it. */
interface FolderCardItem {
  id: string;
  kind: "draft-folder" | "project-folder" | "project";
  source: "draft" | "folder";
  name: string;
  origin: string;
  count: number;
  updatedAt: number;
  projectId?: string;
  dir?: string;
}

interface CollectedProject {
  canvases: CanvasCardItem[];
  folders: FolderCardItem[];
  project?: FolderCardItem;
}

interface AllCanvasesViewProps {
  projects: Project[];
  draftFolders?: DraftFolder[];
  initialFilter?: CanvasFilter;
  onOpenCanvas: (projectId: string, dir: string) => void;
  onNewCanvas: () => void;
  onOpenDraftFolder?: (folderId: string) => void;
  /** Open a project's Canvases page browsing `dir` (the project's `_canvas` root or a folder in it). */
  onOpenProjectFolder?: (projectId: string, dir: string) => void;
}

const PREVIEW_CSP = "<meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'none'\">";

function withPreviewCsp(html: string): string {
  const headMatch = html.match(/<head[^>]*>/i);
  if (headMatch && headMatch.index !== undefined) {
    const at = headMatch.index + headMatch[0].length;
    return `${html.slice(0, at)}${PREVIEW_CSP}${html.slice(at)}`;
  }
  return `${PREVIEW_CSP}${html}`;
}

function draftFolderPath(folderId: string | null | undefined, foldersById: Map<string, DraftFolder>): string {
  if (!folderId) return "Drafts";
  const parts: string[] = [];
  let cur: string | null | undefined = folderId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const f = foldersById.get(cur);
    if (!f) break;
    parts.unshift(f.name);
    cur = f.parentId;
  }
  return parts.length > 0 ? `Drafts / ${parts.join(" / ")}` : "Drafts";
}

async function collectProjectCanvases(
  project: Project,
  foldersById: Map<string, DraftFolder>,
): Promise<CollectedProject> {
  if (project.source === "draft") {
    const folderInfo = draftFolderPath(project.folderId, foldersById);
    try {
      const list = await canvasHubList(project.dir);
      const firstPreviews =
        list.rootPreviewHtmls.length > 0
          ? list.rootPreviewHtmls.slice(0, 3)
          : list.entries.flatMap((e) => e.previewHtmls).slice(0, 3);
      return {
        canvases: [
          {
            id: project.id,
            projectId: project.id,
            source: "draft",
            name: project.title,
            folderInfo,
            dir: project.dir,
            pageCount: list.rootPageCount,
            updatedAt: project.updatedAt,
            previewHtmls: firstPreviews,
          },
        ],
        folders: [],
      };
    } catch {
      return {
        canvases: [
          {
            id: project.id,
            projectId: project.id,
            source: "draft",
            name: project.title,
            folderInfo,
            dir: project.dir,
            pageCount: 0,
            updatedAt: project.updatedAt,
            previewHtmls: [],
          },
        ],
        folders: [],
      };
    }
  }

  const out: CanvasCardItem[] = [];
  const topFolders: FolderCardItem[] = [];
  const walk = async (dir: string, folderLabel: string, depth: number) => {
    try {
      const res = await canvasHubList(dir);
      if (depth === 0 && res.rootPageCount > 0) {
        out.push({
          id: `${project.id}::root`,
          projectId: project.id,
          source: "folder",
          name: project.title,
          folderInfo: `${project.title} / _canvas`,
          dir,
          pageCount: res.rootPageCount,
          updatedAt: project.updatedAt,
          previewHtmls: res.rootPreviewHtmls.slice(0, 3),
        });
      }
      const folders: CanvasHubEntry[] = [];
      for (const entry of res.entries) {
        if (entry.kind === "project") {
          out.push({
            id: entry.dir,
            projectId: project.id,
            source: "folder",
            name: entry.name,
            folderInfo: folderLabel,
            dir: entry.dir,
            pageCount: entry.pageCount,
            updatedAt: entry.updatedAt,
            previewHtmls: entry.previewHtmls,
          });
        } else if (entry.kind === "folder" && depth < 2) {
          folders.push(entry);
          if (depth === 0) {
            topFolders.push({
              id: entry.dir,
              kind: "project-folder",
              source: "folder",
              name: entry.name,
              origin: project.title,
              count: entry.childCount,
              updatedAt: entry.updatedAt,
              projectId: project.id,
              dir: entry.dir,
            });
          }
        }
      }
      await Promise.all(
        folders.map((folder) => walk(folder.dir, `${folderLabel} / ${folder.name}`, depth + 1)),
      );
    } catch {
      // Skip unreadable project folders gracefully.
    }
  };

  await walk(project.dir, `${project.title} / _canvas`, 0);
  return {
    canvases: out,
    folders: topFolders,
    project: {
      id: `project:${project.id}`,
      kind: "project",
      source: "folder",
      name: project.title,
      origin: "Project",
      count: out.length,
      updatedAt: Math.max(project.updatedAt, ...out.map((c) => c.updatedAt)),
      projectId: project.id,
      dir: project.dir,
    },
  };
}

export function AllCanvasesView({
  projects,
  draftFolders = [],
  initialFilter = "all",
  onOpenCanvas,
  onNewCanvas,
  onOpenDraftFolder,
  onOpenProjectFolder,
}: AllCanvasesViewProps) {
  const { tr } = useLang();
  const [items, setItems] = useState<CanvasCardItem[]>([]);
  const [folderItems, setFolderItems] = useState<FolderCardItem[]>([]);
  const [projectItems, setProjectItems] = useState<FolderCardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CanvasFilter>(initialFilter);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const foldersById = new Map(draftFolders.map((f) => [f.id, f]));
    void Promise.all(projects.map((p) => collectProjectCanvases(p, foldersById))).then((groups) => {
      if (cancelled) return;
      const merged = groups.flatMap((g) => g.canvases).sort((a, b) => b.updatedAt - a.updatedAt);
      const drafts = projects.filter((p) => p.source === "draft");
      const subtree = (id: string): Set<string> => {
        const out = new Set<string>([id]);
        for (const f of draftFolders) if (f.parentId === id) for (const x of subtree(f.id)) out.add(x);
        return out;
      };
      const draftFolderCards: FolderCardItem[] = draftFolders
        .filter((f) => !f.parentId)
        .map((f) => {
          const ids = subtree(f.id);
          const inside = drafts.filter((d) => d.folderId && ids.has(d.folderId));
          return {
            id: f.id,
            kind: "draft-folder",
            source: "draft",
            name: f.name,
            origin: "Drafts",
            count: inside.length,
            updatedAt: Math.max(f.createdAt, ...inside.map((d) => d.updatedAt)),
          };
        });
      const projectFolderCards = groups.flatMap((g) => g.folders);
      setItems(merged);
      setFolderItems([...draftFolderCards, ...projectFolderCards].sort((a, b) => b.updatedAt - a.updatedAt));
      setProjectItems(groups.flatMap((g) => (g.project ? [g.project] : [])));
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [projects, draftFolders]);

  const q = query.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (filter === "drafts" && item.source !== "draft") return false;
    if (filter === "projects" && item.source !== "folder") return false;
    if (!q) return true;
    return item.name.toLowerCase().includes(q) || item.folderInfo.toLowerCase().includes(q);
  });
  const folderMatches = (f: FolderCardItem) => {
    if (filter === "drafts" && f.source !== "draft") return false;
    if (filter === "projects" && f.source !== "folder") return false;
    return !q || f.name.toLowerCase().includes(q) || f.origin.toLowerCase().includes(q);
  };
  const visibleFolders = folderItems.filter(folderMatches);
  const visibleProjects = filter === "projects" ? projectItems.filter(folderMatches) : [];

  const openFolder = (f: FolderCardItem) => {
    if (f.kind === "draft-folder") onOpenDraftFolder?.(f.id);
    else if (f.projectId && f.dir) onOpenProjectFolder?.(f.projectId, f.dir);
  };

  const folderGrid = (list: FolderCardItem[]) => (
    <div className="ac-grid ac-folder-grid">
      {list.map((f) => (
        <button
          key={f.id}
          type="button"
          className={f.kind === "project" ? "ch-card ch-folder-card ac-project-folder" : "ch-card ch-folder-card"}
          onClick={() => openFolder(f)}
        >
          <FolderCardFace
            title={<div className="ch-card-title">{f.name}</div>}
            sub={`${f.origin} · ${formatRelativeTime(f.updatedAt, tr)}`}
            count={canvasCountLabel(f.count)}
          />
        </button>
      ))}
    </div>
  );

  return (
    <div className="ac-shell">
      <header className="ac-head">
        <div className="ac-head-left">
          <h2 className="ac-title">All Canvases</h2>
          <span className="ac-count">{visible.length}</span>
          <div className="ac-filters" role="tablist" aria-label="Filter canvas scope">
            {(
              [
                { id: "all", label: "All" },
                { id: "drafts", label: "Drafts" },
                { id: "projects", label: "Projects" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                className={filter === tab.id ? "ac-filter-btn active" : "ac-filter-btn"}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        <div className="ac-head-actions">
          <label className="ac-search">
            <Icon name="search" size={14} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter canvases or folders..."
              aria-label="Filter canvases or folders"
            />
          </label>
          <button type="button" className="ac-new-btn" onClick={onNewCanvas}>
            <Icon name="plus" size={14} />
            <span>New Canvas</span>
          </button>
        </div>
      </header>

      {!loading && visibleProjects.length > 0 && (
        <section className="ac-section">
          <h3 className="ac-section-title">Projects</h3>
          {folderGrid(visibleProjects)}
        </section>
      )}

      {!loading && visibleFolders.length > 0 && (
        <section className="ac-section">
          <h3 className="ac-section-title">Folders</h3>
          {folderGrid(visibleFolders)}
        </section>
      )}

      {!loading && (visibleFolders.length > 0 || visibleProjects.length > 0) && visible.length > 0 && (
        <h3 className="ac-section-title ac-section-gap">Recent canvases</h3>
      )}

      {loading ? (
        <div className="ac-empty">Loading canvases...</div>
      ) : visible.length === 0 ? (
        visibleFolders.length > 0 || visibleProjects.length > 0 ? null : (
        <div className="ac-empty">
          <p>{q ? "No canvases match your filter." : "No canvases yet."}</p>
          <button type="button" className="ac-new-btn" onClick={onNewCanvas}>
            <Icon name="plus" size={14} />
            <span>New Canvas</span>
          </button>
        </div>
        )
      ) : (
        <div className="ac-grid">
          {visible.map((item) => (
            <button
              key={item.id}
              type="button"
              className="ac-card"
              onClick={() => onOpenCanvas(item.projectId, item.dir)}
            >
              <div className="ac-card-preview">
                {item.previewHtmls.length > 0 ? (
                  <div className={`ac-collage count-${Math.min(3, item.previewHtmls.length)}`}>
                    {item.previewHtmls.slice(0, 3).map((html, idx) => (
                      <div key={idx} className="ac-collage-slot">
                        <iframe
                          title={`${item.name} preview ${idx + 1}`}
                          srcDoc={withPreviewCsp(html)}
                          sandbox=""
                          tabIndex={-1}
                          loading="lazy"
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="ac-card-blank">
                    <Icon name="frame" size={22} />
                  </div>
                )}
              </div>
              <div className="ac-card-meta">
                <div className="ac-card-name">{item.name}</div>
                <div className="ac-card-folder">
                  <Icon name="folder" size={12} />
                  <span className="ac-card-folder-text">{item.folderInfo}</span>
                  <span className="ac-card-pages">
                    {item.pageCount} {item.pageCount === 1 ? "page" : "pages"}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
