import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  gitCheckout,
  gitCheckoutPr,
  gitCommit,
  gitCreatePr,
  gitDiff,
  gitDiscard,
  gitExcludeConcepts,
  gitFetch,
  gitGenerateCommitMessage,
  gitInfo,
  gitInit,
  gitPull,
  gitPush,
  isTauri,
  listenProjectChanged,
  listenRepoWebviewUrl,
  proxyUrl,
  repoFiles,
  repoLocalServers,
  repoOpenExternal,
  repoReadFile,
  repoScriptList,
  repoScripts,
  repoScriptStart,
  repoScriptStop,
  repoWebviewClose,
  repoWebviewEval,
  repoWebviewHideAll,
  repoWebviewNavigate,
  repoWebviewSync,
  type GitDiffResult,
  type GitInfo,
  type LocalServerInfo,
  type ProjectScript,
  type RepoFileContent,
  type RepoFileEntry,
  type RunningScriptInfo,
} from "../agent";
import { notifyError } from "../components/ErrorToast";
import { Icon } from "../icons";
import { normalizeUrl } from "../preview/frames";

export function isSensitiveRepoFile(path: string): boolean {
  const base = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return (
    base === ".env" ||
    base.startsWith(".env.") ||
    base.endsWith(".pem") ||
    base.endsWith(".key") ||
    base.endsWith(".p12") ||
    base.endsWith(".pfx") ||
    base === "id_rsa" ||
    base === "id_ed25519" ||
    base.includes("credentials")
  );
}

export type RepoTabKind = "browser" | "files" | "diff";

export interface RepoTab {
  id: string;
  kind: RepoTabKind;
  title: string;
  url?: string;
}

interface RepoWorkspacePaneProps {
  repoDir: string;
  active?: boolean;
  toolbarTarget?: HTMLDivElement | null;
  annotateOpen?: boolean;
  onToggleAnnotate?: () => void;
  activeModel: string;
  runningAgent: boolean;
  onBuildInRepo: () => void;
  onClose: () => void;
}

const RECENT_URLS_KEY = "kanvas.repoRecentUrls.v1";

function loadRecentUrls(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_URLS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function saveRecentUrl(url: string): string[] {
  const clean = url.trim();
  if (!clean) return loadRecentUrls();
  const next = [clean, ...loadRecentUrls().filter((u) => u !== clean)].slice(0, 12);
  try {
    localStorage.setItem(RECENT_URLS_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors.
  }
  return next;
}

export function RepoWorkspacePane({
  repoDir,
  active = true,
  toolbarTarget,
  annotateOpen = false,
  onToggleAnnotate,
  activeModel,
  runningAgent,
  onBuildInRepo,
  onClose,
}: RepoWorkspacePaneProps) {
  const [tabs, setTabs] = useState<RepoTab[]>([
    { id: "browser-1", kind: "browser", title: "Browser", url: "" },
    { id: "diff-1", kind: "diff", title: "Diff" },
  ]);
  const [activeTabId, setActiveTabId] = useState("browser-1");
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [gitMenuOpen, setGitMenuOpen] = useState(false);

  // Browser state
  const [urlInput, setUrlInput] = useState("");
  const [proxiedUrls, setProxiedUrls] = useState<Record<string, string>>({});
  const [browserMobile, setBrowserMobile] = useState(false);
  const [recentUrls, setRecentUrls] = useState<string[]>(loadRecentUrls);
  const [servers, setServers] = useState<LocalServerInfo[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const frameBoxRef = useRef<HTMLDivElement>(null);
  const nativeBrowser = isTauri();
  const webviewLabel = (tabId: string) => `repo-browser-${tabId}`;

  // Git & Repo state
  const [git, setGit] = useState<GitInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [commitMsg, setCommitMsg] = useState("");
  const [selectedPaths, setSelectedPaths] = useState<Record<string, boolean>>({});
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [newBranch, setNewBranch] = useState("");
  const [prCheckoutRef, setPrCheckoutRef] = useState("");
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");
  const [prDraft, setPrDraft] = useState(false);
  const [expandedDiffs, setExpandedDiffs] = useState<Record<string, boolean>>({});
  const [diffCache, setDiffCache] = useState<Record<string, GitDiffResult>>({});

  // Files & Scripts state
  const [files, setFiles] = useState<RepoFileEntry[]>([]);
  const [fileQuery, setFileQuery] = useState("");
  const [filePreview, setFilePreview] = useState<RepoFileContent | null>(null);
  const [scripts, setScripts] = useState<ProjectScript[]>([]);
  const [runningScripts, setRunningScripts] = useState<RunningScriptInfo[]>([]);
  const [logsOpenId, setLogsOpenId] = useState<string | null>(null);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  useEffect(() => {
    if (activeTab?.kind === "browser") {
      setUrlInput(activeTab.url ?? "");
    }
  }, [activeTab?.id, activeTab?.kind, activeTab?.url]);

  const refreshGit = useCallback(async () => {
    try {
      const info = await gitInfo(repoDir);
      setGit(info);
      setDiffCache({});
    } catch (err) {
      notifyError("Gagal memuat status Git", String(err));
    }
  }, [repoDir]);

  const refreshEnv = useCallback(async () => {
    try {
      const [sc, running, srv] = await Promise.all([
        repoScripts(repoDir),
        repoScriptList(repoDir),
        repoLocalServers(),
      ]);
      setScripts(sc);
      setRunningScripts(running);
      setServers(srv);
    } catch {
      // Ignore probe errors.
    }
  }, [repoDir]);

  const refreshFiles = useCallback(async () => {
    try {
      setFiles(await repoFiles(repoDir));
    } catch (err) {
      notifyError("Gagal membaca berkas repo", String(err));
    }
  }, [repoDir]);

  useEffect(() => {
    void refreshGit();
    void refreshEnv();
    setDiffCache({});
    setExpandedDiffs({});
    setFilePreview(null);
  }, [repoDir, refreshGit, refreshEnv]);

  useEffect(() => {
    if (!runningAgent) {
      void refreshGit();
      if (activeTab?.kind === "files") void refreshFiles();
    }
  }, [runningAgent, refreshGit, refreshFiles, activeTab?.kind]);

  useEffect(() => {
    if (activeTab?.kind === "files" && files.length === 0) {
      void refreshFiles();
    }
  }, [activeTab?.kind, files.length, refreshFiles]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      void refreshEnv();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [active, refreshEnv]);

  useEffect(() => {
    if (!active) return;
    let debounce: number | undefined;
    let unlisten: (() => void) | undefined;
    let alive = true;
    const trigger = () => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => {
        void refreshGit();
        void refreshEnv();
        if (activeTab?.kind === "files") void refreshFiles();
      }, 600);
    };
    void listenProjectChanged(repoDir, trigger).then((off) => {
      if (alive) unlisten = off;
      else off();
    });
    const onFocus = () => {
      void refreshGit();
      void refreshEnv();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      window.clearTimeout(debounce);
      unlisten?.();
      window.removeEventListener("focus", onFocus);
    };
  }, [active, repoDir, refreshGit, refreshEnv, refreshFiles, activeTab?.kind]);

  const openTab = (kind: RepoTabKind, initialUrl?: string) => {
    setAddMenuOpen(false);
    if (kind !== "browser") {
      const existing = tabs.find((t) => t.kind === kind);
      if (existing) {
        setActiveTabId(existing.id);
        return;
      }
    }
    const id = `${kind}-${Date.now().toString(36)}`;
    const title =
      kind === "browser"
        ? initialUrl
          ? initialUrl.replace(/^https?:\/\//, "").split("/")[0] || "Browser"
          : "Browser"
        : kind === "files"
          ? "Files"
          : "Diff";
    const nextTab: RepoTab = { id, kind, title, url: initialUrl ?? "" };
    setTabs((prev) => [...prev, nextTab]);
    setActiveTabId(id);
    if (kind === "browser" && initialUrl) void navigateTab(id, initialUrl);
  };

  const toggleDiffFile = useCallback(
    async (path: string, forceOpen?: boolean) => {
      const nextOpen = forceOpen ?? !expandedDiffs[path];
      setExpandedDiffs((prev) => ({ ...prev, [path]: nextOpen }));
      if (nextOpen && !diffCache[path]) {
        try {
          const res = await gitDiff(repoDir, path);
          setDiffCache((prev) => ({ ...prev, [path]: res }));
        } catch (err) {
          notifyError("Gagal membaca diff", String(err));
        }
      }
    },
    [expandedDiffs, diffCache, repoDir],
  );

  useEffect(() => {
    if (activeTab?.kind === "diff" && git && git.files.length > 0) {
      const anyOpen = git.files.some((f) => expandedDiffs[f.path]);
      if (!anyOpen) {
        void toggleDiffFile(git.files[0].path, true);
      }
    }
  }, [activeTab?.kind, git, expandedDiffs, toggleDiffFile]);

  const closeTab = (id: string) => {
    if (nativeBrowser) void repoWebviewClose(webviewLabel(id));
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.findIndex((t) => t.id === id);
      const next = prev.filter((t) => t.id !== id);
      if (activeTabId === id) {
        setActiveTabId((next[idx] ?? next[idx - 1] ?? next[0]).id);
      }
      return next;
    });
  };

  const navigateTab = async (tabId: string, rawUrl: string) => {
    const clean = rawUrl.trim();
    if (!clean) {
      setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, url: "", title: "Browser" } : t)),
      );
      return;
    }
    const normalized = normalizeUrl(clean);
    const label = normalized.replace(/^https?:\/\//, "").split("/")[0] || "Browser";
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, url: normalized, title: label } : t)),
    );
    setUrlInput(normalized);
    setRecentUrls(saveRecentUrl(normalized));
    if (nativeBrowser) {
      void repoWebviewNavigate(webviewLabel(tabId), normalized);
      return;
    }
    try {
      const proxied = await proxyUrl(normalized);
      setProxiedUrls((prev) => ({ ...prev, [normalized]: proxied }));
    } catch {
      // Fallback to direct URL if proxy unavailable.
    }
  };

  const browserVisible =
    nativeBrowser &&
    active &&
    activeTab?.kind === "browser" &&
    Boolean(activeTab.url) &&
    !annotateOpen &&
    !addMenuOpen &&
    !gitMenuOpen &&
    !branchMenuOpen &&
    !prModalOpen;

  useEffect(() => {
    if (!nativeBrowser) return;
    let unlisten: (() => void) | null = null;
    void listenRepoWebviewUrl(({ label, url }) => {
      if (!label.startsWith("repo-browser-")) return;
      const tabId = label.slice("repo-browser-".length);
      const nextTitle = url.replace(/^https?:\/\//, "").split("/")[0] || "Browser";
      setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, url, title: nextTitle } : t)));
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
      void repoWebviewHideAll();
    };
  }, [nativeBrowser]);

  useEffect(() => {
    if (!nativeBrowser) return;
    const activeBrowserUrl = activeTab?.kind === "browser" ? activeTab.url ?? "" : "";
    const activeLabel = activeTab?.kind === "browser" ? webviewLabel(activeTab.id) : "";

    const sync = () => {
      // Hide other browser tabs first so only the active tab is visible.
      for (const t of tabs) {
        if (t.kind === "browser" && t.id !== activeTab?.id && t.url) {
          void repoWebviewSync(webviewLabel(t.id), t.url, 0, 0, 0, 0, false);
        }
      }
      if (!activeLabel || !activeBrowserUrl || !browserVisible) {
        if (activeLabel) void repoWebviewSync(activeLabel, activeBrowserUrl, 0, 0, 0, 0, false);
        else void repoWebviewHideAll();
        return;
      }
      const box = frameBoxRef.current;
      if (!box) return;
      const r = box.getBoundingClientRect();
      void repoWebviewSync(
        activeLabel,
        activeBrowserUrl,
        Math.round(r.left),
        Math.round(r.top),
        Math.round(r.width),
        Math.round(r.height),
        true,
      ).catch((err) => {
        console.error("repo_webview_sync failed", err);
      });
    };

    sync();
    const box = frameBoxRef.current;
    const observer = box ? new ResizeObserver(sync) : null;
    if (box && observer) observer.observe(box);
    window.addEventListener("resize", sync);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [nativeBrowser, activeTab?.id, activeTab?.kind, activeTab?.url, browserVisible, browserMobile, tabs]);

  const runGitAction = async (label: string, fn: () => Promise<GitInfo>) => {
    setBusy(label);
    try {
      setGit(await fn());
    } catch (err) {
      notifyError(`Git ${label} gagal`, String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateMessage = async () => {
    setBusy("ai-msg");
    try {
      const msg = await gitGenerateCommitMessage(repoDir, activeModel);
      if (msg) setCommitMsg(msg);
    } catch (err) {
      notifyError("Gagal membuat pesan commit AI", String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCommit = async (andPush: boolean) => {
    const msg = commitMsg.trim();
    if (!msg) return;
    const chosen = Object.entries(selectedPaths)
      .filter(([, checked]) => checked)
      .map(([path]) => path);
    setBusy(andPush ? "commit-push" : "commit");
    try {
      let next = await gitCommit(repoDir, msg, chosen.length > 0 ? chosen : undefined);
      setCommitMsg("");
      setSelectedPaths({});
      if (andPush) next = await gitPush(repoDir);
      setGit(next);
    } catch (err) {
      notifyError(andPush ? "Commit & Push gagal" : "Commit gagal", String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleOpenPrFlow = () => {
    if (!git) return;
    if (git.activePr) {
      void repoOpenExternal(repoDir, git.activePr.url);
      return;
    }
    if (git.ghAvailable) {
      setPrTitle(git.branch.replace(/[-_]/g, " "));
      setPrBody("");
      setPrModalOpen(true);
      return;
    }
    if (git.githubUrl) {
      void repoOpenExternal(
        repoDir,
        `${git.githubUrl}/compare/${encodeURIComponent(git.branch)}?expand=1`,
      );
    }
  };

  const handleCreatePrSubmit = async () => {
    if (!prTitle.trim()) return;
    setBusy("create-pr");
    try {
      const url = await gitCreatePr(repoDir, prTitle.trim(), prBody.trim(), prDraft);
      setPrModalOpen(false);
      await refreshGit();
      if (url.startsWith("http")) void repoOpenExternal(repoDir, url);
    } catch (err) {
      notifyError("Gagal membuat PR", String(err));
    } finally {
      setBusy(null);
    }
  };

  const filteredFiles = useMemo(() => {
    const q = fileQuery.trim().toLowerCase();
    if (!q) return files.slice(0, 300);
    return files.filter((f) => f.path.toLowerCase().includes(q)).slice(0, 300);
  }, [files, fileQuery]);

  const runningByName = useMemo(() => {
    const map = new Map<string, RunningScriptInfo>();
    for (const s of runningScripts) if (s.running) map.set(s.name, s);
    return map;
  }, [runningScripts]);

  const tabBar = (
      <div className={toolbarTarget ? "repo-ws-bar in-strip" : "repo-ws-bar"} data-tauri-drag-region>
        <div className="repo-ws-tabs" role="tablist" data-tauri-drag-region>
          {tabs.map((tab) => {
            const tabActive = tab.id === activeTab?.id;
            const icon = tab.kind === "browser" ? "globe" : tab.kind === "files" ? "file" : "sliders";
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={tabActive}
                className={tabActive ? "repo-ws-tab active" : "repo-ws-tab"}
                onClick={() => setActiveTabId(tab.id)}
              >
                <Icon name={icon} size={13} />
                <span className="repo-ws-tab-title">{tab.title}</span>
                {tab.kind === "diff" && git && git.files.length > 0 && (
                  <span className="repo-ws-badge">{git.files.length}</span>
                )}
                {tabs.length > 1 && (
                  <button
                    type="button"
                    className="repo-ws-tab-close"
                    aria-label={`Tutup ${tab.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(tab.id);
                    }}
                  >
                    <Icon name="x" size={11} />
                  </button>
                )}
              </div>
            );
          })}
          <div className="repo-ws-add-wrap">
            <button
              type="button"
              className="repo-ws-add-btn"
              aria-label="Tambah tab"
              onClick={() => setAddMenuOpen((o) => !o)}
            >
              <Icon name="plus" size={14} />
            </button>
            {addMenuOpen && (
              <div className="repo-ws-add-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => openTab("browser")}>
                  <Icon name="globe" size={14} />
                  <span>Browser</span>
                  <kbd>B</kbd>
                </button>
                <button type="button" role="menuitem" onClick={() => openTab("files")}>
                  <Icon name="file" size={14} />
                  <span>Files</span>
                  <kbd>F</kbd>
                </button>
                <button type="button" role="menuitem" onClick={() => openTab("diff")}>
                  <Icon name="sliders" size={14} />
                  <span>Diff</span>
                  <kbd>D</kbd>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="repo-ws-right" data-tauri-drag-region>
          <button
            type="button"
            className="repo-chip-btn"
            data-tooltip="Implementasikan _canvas/ ke codebase repo"
            onClick={onBuildInRepo}
          >
            <Icon name="sparkle" size={13} />
            <span>Build from _canvas</span>
          </button>
          <button
            type="button"
            className={gitMenuOpen ? "repo-chip-btn active" : "repo-chip-btn"}
            data-tooltip="Source Control, Commit, Branch & Scripts"
            onClick={() => setGitMenuOpen((o) => !o)}
          >
            <Icon name="gitBranch" size={13} />
            <span>{git?.isRepo ? git.branch : "Git"}</span>
            {git && git.files.length > 0 && (
              <span className="repo-ws-badge">{git.files.length}</span>
            )}
          </button>
          {!toolbarTarget && (
            <button
              type="button"
              className="icon-btn small"
              aria-label="Tutup panel kanan"
              data-tooltip="Tutup panel kanan"
              onClick={onClose}
            >
              <Icon name="x" size={14} />
            </button>
          )}
        </div>
      </div>
  );

  return (
    <section className="repo-workspace" aria-label="Repo Workspace">
      {toolbarTarget ? createPortal(tabBar, toolbarTarget) : tabBar}

      <div className="repo-browser-pane" hidden={activeTab?.kind !== "browser"}>
        <form
          className="repo-browser-nav"
          onSubmit={(e) => {
            e.preventDefault();
            if (activeTab?.kind === "browser") void navigateTab(activeTab.id, urlInput);
          }}
        >
            <button
              type="button"
              className="icon-btn small"
              aria-label="Back"
              onClick={() => {
                if (nativeBrowser && activeTab?.kind === "browser") {
                  void repoWebviewEval(webviewLabel(activeTab.id), "window.history.back()");
                } else {
                  iframeRef.current?.contentWindow?.history.back();
                }
              }}
            >
              <Icon name="chevronLeft" size={14} />
            </button>
            <button
              type="button"
              className="icon-btn small"
              aria-label="Reload"
              onClick={() => {
                if (nativeBrowser && activeTab?.kind === "browser") {
                  void repoWebviewEval(webviewLabel(activeTab.id), "window.location.reload()");
                } else {
                  setReloadTick((n) => n + 1);
                }
              }}
            >
              <Icon name="refresh" size={13} />
            </button>
            <input
              type="text"
              className="repo-browser-url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Search or enter URL (mis. localhost:5173)"
              spellCheck={false}
            />
            <button
              type="button"
              className={browserMobile ? "icon-btn small active" : "icon-btn small"}
              data-tooltip={browserMobile ? "Desktop width" : "Mobile width"}
              onClick={() => setBrowserMobile((v) => !v)}
            >
              <Icon name={browserMobile ? "smartphone" : "frame"} size={14} />
            </button>
            {activeTab?.kind === "browser" && activeTab.url && (
              <button
                type="button"
                className="icon-btn small"
                data-tooltip="Buka di browser eksternal"
                onClick={() => void repoOpenExternal(repoDir, activeTab.url!)}
              >
                <Icon name="cornerUpRight" size={13} />
              </button>
            )}
            {onToggleAnnotate && (
              <button
                type="button"
                className={annotateOpen ? "repo-chip-btn active" : "repo-chip-btn"}
                data-tooltip={annotateOpen ? "Batalkan anotasi (Esc)" : "Annotate elemen"}
                onClick={onToggleAnnotate}
              >
                <Icon name="annotate" size={13} />
                <span>{annotateOpen ? "Selecting" : "Annotate"}</span>
              </button>
            )}
          </form>

          {activeTab?.kind === "browser" && !activeTab.url && (
            <div className="repo-browser-home">
              <div className="repo-browser-home-inner">
                <div className="repo-home-group">
                  <div className="repo-home-title">Local servers</div>
                  {servers.length === 0 ? (
                    <div className="repo-home-empty">
                      Tidak ada dev server lokal terdeteksi. Jalankan script `dev` di tab Diff & Git.
                    </div>
                  ) : (
                    <div className="repo-home-list">
                      {servers.map((srv) => (
                        <button
                          key={srv.port}
                          type="button"
                          className="repo-home-card"
                          onClick={() => void navigateTab(activeTab.id, srv.url)}
                        >
                          <span className="repo-server-dot" />
                          <div className="repo-home-meta">
                            <strong>localhost:{srv.port}</strong>
                            <span>{srv.url}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {recentUrls.length > 0 && (
                  <div className="repo-home-group">
                    <div className="repo-home-title">Recently used</div>
                    <div className="repo-home-list">
                      {recentUrls.map((u) => (
                        <button
                          key={u}
                          type="button"
                          className="repo-home-card"
                          onClick={() => void navigateTab(activeTab.id, u)}
                        >
                          <Icon name="globe" size={14} />
                          <div className="repo-home-meta">
                            <strong>{u.replace(/^https?:\/\//, "").split("/")[0]}</strong>
                            <span>{u}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
          <div
            className="repo-browser-stage"
            hidden={!(activeTab?.kind === "browser" && activeTab.url)}
          >
            {nativeBrowser ? (
              <div
                ref={frameBoxRef}
                className={browserMobile ? "repo-browser-frame mobile" : "repo-browser-frame"}
              />
            ) : (
              tabs
                .filter((t): t is RepoTab & { url: string } => t.kind === "browser" && Boolean(t.url))
                .map((t) => (
                  <iframe
                    key={`${t.id}:${t.url}:${t.id === activeTab?.id ? reloadTick : 0}`}
                    ref={t.id === activeTab?.id ? iframeRef : undefined}
                    hidden={t.id !== activeTab?.id}
                    className={browserMobile ? "repo-browser-frame mobile" : "repo-browser-frame"}
                    src={proxiedUrls[t.url] ?? t.url}
                    title={t.title}
                  />
                ))
            )}
          </div>
        </div>

      <div className="repo-split-pane" hidden={activeTab?.kind !== "files"}>
          <div className="repo-split-left">
            <div className="repo-quick-row">
              <button type="button" className="repo-chip-btn" onClick={() => void repoOpenExternal(repoDir, "finder")}>
                Finder
              </button>
              <button type="button" className="repo-chip-btn" onClick={() => void repoOpenExternal(repoDir, "cursor")}>
                Cursor
              </button>
              <button type="button" className="repo-chip-btn" onClick={() => void repoOpenExternal(repoDir, "zed")}>
                Zed
              </button>
              <button type="button" className="repo-chip-btn" onClick={() => void repoOpenExternal(repoDir, "terminal")}>
                Terminal
              </button>
            </div>
            <input
              type="search"
              className="repo-file-search"
              value={fileQuery}
              onChange={(e) => setFileQuery(e.target.value)}
              placeholder="Search files..."
            />
            <div className="repo-split-list">
              {filteredFiles.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  className={filePreview?.path === f.path ? "repo-file-item active" : "repo-file-item"}
                  onClick={() =>
                    void repoReadFile(repoDir, f.path)
                      .then(setFilePreview)
                      .catch((e) => notifyError("Gagal membaca berkas", String(e)))
                  }
                >
                  <Icon name="file" size={12} />
                  <span>{f.path}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="repo-split-right">
            {filePreview ? (
              filePreview.omittedReason ? (
                <div className="repo-empty-center">{filePreview.omittedReason}</div>
              ) : (
                <pre className="repo-code-view">{filePreview.content}</pre>
              )
            ) : (
              <div className="repo-empty-center">Pilih berkas di sebelah kiri untuk pratinjau.</div>
            )}
          </div>
      </div>

      <div className="repo-diff-pane" hidden={activeTab?.kind !== "diff"}>
        <div className="repo-diff-toolbar">
          <div className="repo-diff-toolbar-left">
            <span className="repo-diff-title">Changes</span>
            {git?.isRepo && (
              <span className="repo-diff-branch">
                {git.branch}
                {git.remoteUrl ? ` → origin/${git.branch}` : ""}
              </span>
            )}
          </div>
          <div className="repo-diff-toolbar-right">
            {git?.isRepo && (
              <span className="repo-diff-totals">
                <span className="diff-add">+{git.totalAdditions}</span>{" "}
                <span className="diff-del">-{git.totalDeletions}</span>
              </span>
            )}
            <button
              type="button"
              className="icon-btn small"
              data-tooltip="Refresh diff"
              onClick={() => void refreshGit()}
            >
              <Icon name="refresh" size={13} />
            </button>
            <button
              type="button"
              className="icon-btn small"
              data-tooltip="Tutup semua accordion"
              onClick={() => setExpandedDiffs({})}
            >
              <Icon name="chevronUp" size={13} />
            </button>
          </div>
        </div>

        {!git?.isRepo ? (
          <div className="repo-empty-center">
            <p>Folder ini belum memakai Git.</p>
            <button
              type="button"
              className="repo-primary-btn"
              disabled={busy !== null}
              onClick={() => void runGitAction("init", () => gitInit(repoDir))}
            >
              Initialize Git
            </button>
          </div>
        ) : git.files.length === 0 ? (
          <div className="repo-empty-center">Working tree clean — tidak ada perubahan.</div>
        ) : (
          <div className="repo-diff-layout">
            <div className="repo-diff-accordions">
              {git.files.map((file, idx) => {
                const open = Boolean(expandedDiffs[file.path]);
                const cached = diffCache[file.path];
                return (
                  <div key={file.path} id={`diff-acc-${idx}`} className="repo-diff-acc">
                    <div className="repo-diff-acc-head">
                      <button
                        type="button"
                        className="repo-diff-acc-toggle"
                        onClick={() => void toggleDiffFile(file.path)}
                      >
                        <Icon name={open ? "chevronDown" : "chevronUp"} size={12} />
                        <span className={`repo-status-badge s-${file.status === "?" ? "u" : file.status.toLowerCase()}`}>
                          {file.status}
                        </span>
                        <span className="repo-diff-acc-path">{file.path}</span>
                      </button>
                      <span className="repo-diff-acc-stats">
                        {file.additions > 0 && <span className="diff-add">+{file.additions}</span>}
                        {file.deletions > 0 && <span className="diff-del">-{file.deletions}</span>}
                      </span>
                      <button
                        type="button"
                        className="repo-discard-btn"
                        data-tooltip="Buang perubahan"
                        onClick={() => {
                          if (window.confirm(`Buang perubahan pada ${file.path}?`)) {
                            void runGitAction("discard", () => gitDiscard(repoDir, file.path));
                          }
                        }}
                      >
                        <Icon name="x" size={12} />
                      </button>
                    </div>
                    {open && (
                      <div className="repo-diff-acc-body">
                        {!cached ? (
                          <div className="repo-diff-loading">Memuat diff...</div>
                        ) : cached.omittedReason ? (
                          <div className="repo-diff-loading">{cached.omittedReason}</div>
                        ) : !cached.diff.trim() ? (
                          <div className="repo-diff-loading">Tidak ada perubahan teks.</div>
                        ) : (
                          <pre className="repo-diff-pre">
                            {cached.diff.split("\n").map((line, i) => {
                              const cls = line.startsWith("+") && !line.startsWith("+++")
                                ? "line-add"
                                : line.startsWith("-") && !line.startsWith("---")
                                  ? "line-del"
                                  : line.startsWith("@@")
                                    ? "line-hunk"
                                    : "";
                              return <div key={i} className={cls}>{line}</div>;
                            })}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <aside className="repo-diff-files-col" aria-label="Changed files">
              <div className="repo-diff-files-head">
                <span>Files</span>
                <span className="repo-ws-badge">{git.files.length}</span>
              </div>
              <div className="repo-diff-files-list">
                {git.files.map((file, idx) => (
                  <button
                    key={file.path}
                    type="button"
                    className={expandedDiffs[file.path] ? "repo-diff-file-link active" : "repo-diff-file-link"}
                    onClick={() => {
                      void toggleDiffFile(file.path, true);
                      document.getElementById(`diff-acc-${idx}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                  >
                    <span className="repo-diff-file-name" title={file.path}>{file.path}</span>
                    <span className={`repo-status-badge s-${file.status === "?" ? "u" : file.status.toLowerCase()}`}>
                      {file.status}
                    </span>
                  </button>
                ))}
              </div>
            </aside>
          </div>
        )}
      </div>

      {gitMenuOpen && (
        <div className="repo-git-popover" role="dialog" aria-label="Git & Project Controls">
          <div className="repo-git-pop-head">
            <span className="repo-git-pop-title">Workspace & Git</span>
            <button type="button" className="icon-btn small" onClick={() => setGitMenuOpen(false)}>
              <Icon name="x" size={13} />
            </button>
          </div>
          <div className="repo-quick-row">
            <button type="button" className="repo-chip-btn" onClick={() => void repoOpenExternal(repoDir, "finder")}>Finder</button>
            <button type="button" className="repo-chip-btn" onClick={() => void repoOpenExternal(repoDir, "cursor")}>Cursor</button>
            <button type="button" className="repo-chip-btn" onClick={() => void repoOpenExternal(repoDir, "zed")}>Zed</button>
            <button type="button" className="repo-chip-btn" onClick={() => void repoOpenExternal(repoDir, "terminal")}>Terminal</button>
          </div>

          {!git?.isRepo ? (
            <div className="repo-empty-box">
              <p>Folder ini belum memakai Git.</p>
              <button type="button" className="repo-primary-btn" disabled={busy !== null} onClick={() => void runGitAction("init", () => gitInit(repoDir))}>
                Initialize Git
              </button>
            </div>
          ) : (
            <>
              <div className="repo-branch-row">
                <button type="button" className="repo-branch-btn" onClick={() => setBranchMenuOpen((o) => !o)}>
                  <span className="repo-branch-name">{git.branch}</span>
                  <Icon name="chevronDown" size={12} />
                </button>
                <div className="repo-sync-btns">
                  <button type="button" className="repo-mini-btn" disabled={busy !== null} onClick={() => void runGitAction("fetch", () => gitFetch(repoDir))}>Fetch</button>
                  <button type="button" className="repo-mini-btn" disabled={busy !== null} onClick={() => void runGitAction("pull", () => gitPull(repoDir))}>
                    Pull{git.behind > 0 ? ` ↓${git.behind}` : ""}
                  </button>
                  <button type="button" className="repo-mini-btn" disabled={busy !== null} onClick={() => void runGitAction("push", () => gitPush(repoDir))}>
                    Push{git.ahead > 0 ? ` ↑${git.ahead}` : ""}
                  </button>
                </div>
              </div>

              {branchMenuOpen && (
                <div className="repo-branch-popover">
                  <div className="repo-branch-list">
                    {git.branches.map((b) => (
                      <button
                        key={b}
                        type="button"
                        className={b === git.branch ? "repo-branch-item active" : "repo-branch-item"}
                        onClick={() => {
                          setBranchMenuOpen(false);
                          if (b !== git.branch) {
                            void runGitAction("checkout", () => gitCheckout(repoDir, b, false, git.files.length > 0));
                          }
                        }}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                  <form
                    className="repo-branch-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newBranch.trim()) return;
                      const name = newBranch.trim();
                      setNewBranch("");
                      setBranchMenuOpen(false);
                      void runGitAction("branch", () => gitCheckout(repoDir, name, true));
                    }}
                  >
                    <input type="text" value={newBranch} onChange={(e) => setNewBranch(e.target.value)} placeholder="New branch..." />
                    <button type="submit">Create</button>
                  </form>
                  {git.ghAvailable && (
                    <form
                      className="repo-branch-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!prCheckoutRef.trim()) return;
                        const ref = prCheckoutRef.trim();
                        setPrCheckoutRef("");
                        setBranchMenuOpen(false);
                        void runGitAction("pr-checkout", () => gitCheckoutPr(repoDir, ref));
                      }}
                    >
                      <input type="text" value={prCheckoutRef} onChange={(e) => setPrCheckoutRef(e.target.value)} placeholder="Checkout PR #..." />
                      <button type="submit">PR</button>
                    </form>
                  )}
                </div>
              )}

              {(git.githubUrl || git.activePr) && (
                <button type="button" className="repo-pr-btn" onClick={handleOpenPrFlow}>
                  {git.activePr
                    ? `PR #${git.activePr.number} · ${git.activePr.isDraft ? "Draft" : git.activePr.state}`
                    : "Create PR on GitHub"}
                </button>
              )}

              {prModalOpen && (
                <div className="repo-pr-form">
                  <input type="text" value={prTitle} onChange={(e) => setPrTitle(e.target.value)} placeholder="PR title..." />
                  <textarea rows={2} value={prBody} onChange={(e) => setPrBody(e.target.value)} placeholder="Summary (opsional)..." />
                  <div className="repo-pr-form-actions">
                    <label className="repo-check">
                      <input type="checkbox" checked={prDraft} onChange={(e) => setPrDraft(e.target.checked)} />
                      <span>Draft PR</span>
                    </label>
                    <div>
                      <button type="button" className="repo-mini-btn" onClick={() => setPrModalOpen(false)}>Batal</button>
                      <button type="button" className="repo-primary-btn" disabled={busy !== null || !prTitle.trim()} onClick={() => void handleCreatePrSubmit()}>Create PR</button>
                    </div>
                  </div>
                </div>
              )}

              {!git.conceptsIgnored && git.files.some((f) => f.path.startsWith("_canvas") || f.path.startsWith("_concepts")) && (
                <div className="repo-hint-row">
                  <span>_canvas/ ter-track Git</span>
                  <button type="button" className="repo-mini-btn" onClick={() => void runGitAction("exclude", () => gitExcludeConcepts(repoDir))}>
                    Exclude lokal
                  </button>
                </div>
              )}

              <div className="repo-commit-box">
                <div className="repo-commit-input-wrap">
                  <textarea rows={2} value={commitMsg} onChange={(e) => setCommitMsg(e.target.value)} placeholder="Commit message..." />
                  <button
                    type="button"
                    className="repo-ai-msg-btn"
                    data-tooltip="Generate commit message (AI)"
                    disabled={busy !== null || git.files.length === 0}
                    onClick={() => void handleGenerateMessage()}
                  >
                    <Icon name="sparkle" size={13} />
                  </button>
                </div>
                {git.files.some((f) => isSensitiveRepoFile(f.path)) && (
                  <div className="repo-sensitive-warn">
                    Perhatian: ada berkas sensitif (.env / .key / .pem) di daftar perubahan.
                  </div>
                )}
                <div className="repo-commit-actions">
                  <button type="button" className="repo-secondary-btn" disabled={busy !== null || !commitMsg.trim() || git.files.length === 0} onClick={() => void handleCommit(false)}>
                    Commit
                  </button>
                  <button type="button" className="repo-primary-btn" disabled={busy !== null || !commitMsg.trim() || git.files.length === 0} onClick={() => void handleCommit(true)}>
                    Commit & Push
                  </button>
                </div>
              </div>
            </>
          )}

          {scripts.length > 0 && (
            <div className="repo-scripts-box">
              <div className="repo-section-title"><span>Scripts</span></div>
              {scripts.slice(0, 5).map((sc) => {
                const scActive = runningByName.get(sc.name);
                return (
                  <div key={sc.name} className="repo-script-row">
                    <span>{sc.name}</span>
                    <div className="repo-script-btns">
                      {scActive ? (
                        <>
                          <button type="button" className="repo-mini-btn" onClick={() => setLogsOpenId((c) => (c === scActive.id ? null : scActive.id))}>Log</button>
                          <button type="button" className="repo-mini-btn danger" onClick={() => void repoScriptStop(scActive.id).then(() => refreshEnv())}>Stop</button>
                        </>
                      ) : (
                        <button type="button" className="repo-mini-btn" onClick={() => void repoScriptStart(repoDir, sc.name).then((i) => { setLogsOpenId(i.id); return refreshEnv(); }).catch((e) => notifyError("Script gagal", String(e)))}>
                          Run
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {logsOpenId && (
                <pre className="repo-script-logs">
                  {runningScripts.find((r) => r.id === logsOpenId)?.logs.slice(-20).join("\n") || "Menunggu output..."}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
