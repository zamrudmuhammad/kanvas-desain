import { useEffect, useMemo, useRef, useState } from "react";
import { claudeStatus, installClaude, isTauri, pageCreate, setClaudePath, type ClaudeStatus } from "./agent";
import { AccountMenu, type ThemeChoice } from "./account/AccountMenu";
import { AnnotateOverlay, type AnnotateResult } from "./annotate/AnnotateOverlay";
import { Icon } from "./icons";
import { ChatPane, type SessionItem } from "./chat/ChatPane";
import { Frames } from "./preview/Artboard";
import { Canvas, type CanvasHandle } from "./preview/Canvas";
import { usePreview } from "./preview/usePreview";
import { AddProjectDialog } from "./shell/AddProjectDialog";
import { Sidebar, type SidebarItem } from "./shell/Sidebar";
import { TabStrip, type TabInfo } from "./shell/TabStrip";
import { projectIsRunning, sessionsOf, type Workspace } from "./workspace/store";
import { useWorkspace } from "./workspace/useWorkspace";
import { ChatResizer } from "./chat/ChatResizer";
import { useFrames } from "./preview/useFrames";
import { CLAUDE_PROVIDER, loadProviders, saveProviders, type Provider } from "./providers";
import { PageDock } from "./preview/PageDock";
import { layoutFrames } from "./preview/frames";

const THEME_KEY = "kanvas.theme";
const SIDEBAR_KEY = "kanvas.sidebar";
const ROOT_NAME = "Kanvas Desain";
const CHAT_WIDTH_KEY = "kanvas.chatWidth";
const CHAT_DEFAULT = 380;
const CHAT_MIN = 320;
const CHAT_MAX = 640;
const CANVAS_MIN = 320;

function storedChatWidth(): number {
  const value = Number(localStorage.getItem(CHAT_WIDTH_KEY));
  return value >= CHAT_MIN && value <= CHAT_MAX ? value : CHAT_DEFAULT;
}

function storedTheme(): ThemeChoice {
  const value = localStorage.getItem(THEME_KEY);
  return value === "light" || value === "dark" ? value : "system";
}

function sidebarItems(
  workspace: Workspace,
  source: "draft" | "folder",
  activeId: string | null,
): SidebarItem[] {
  return workspace.projectOrder.flatMap((id) => {
    const project = workspace.projects[id];
    if (!project || project.source !== source) return [];
    return [
      {
        id,
        title: project.title,
        running: projectIsRunning(workspace, id),
        active: id === activeId,
        external: project.external,
      },
    ];
  });
}

/** Tabs: the projects that are open. */
function projectTabs(workspace: Workspace): TabInfo[] {
  return workspace.open.flatMap((id) => {
    const project = workspace.projects[id];
    if (!project) return [];
    return [{ id, title: project.title, running: projectIsRunning(workspace, id) }];
  });
}

/** Chat history: sessions of the active project. */
function sessionItems(workspace: Workspace, projectId: string): SessionItem[] {
  return sessionsOf(workspace, projectId).map((session) => ({
    id: session.id,
    title: session.chat.title,
    updatedAt: session.updatedAt,
    running: session.chat.runId !== null,
  }));
}

export default function App() {
  const w = useWorkspace();
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [annotateOpen, setAnnotateOpen] = useState(false);
  const [annotateDraft, setAnnotateDraft] = useState<{ nonce: number; text: string } | null>(null);
  const [attachThumbs, setAttachThumbs] = useState<Record<string, string>>({});
  const [addOpen, setAddOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>(storedTheme);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(
    () => localStorage.getItem(SIDEBAR_KEY) !== "0",
  );
  const [chatWidth, setChatWidth] = useState<number>(storedChatWidth);
  const [providers, setProviders] = useState<Provider[]>(loadProviders);
  const { workspace, activeProject, activeSession } = w;
  const preview = usePreview(activeProject?.dir ?? null);
  const frames = useFrames(activeProject?.dir ?? null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const addProvider = (provider: Provider) => setProviders((prev) => [...prev, provider]);
  const canvas = useRef<CanvasHandle>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const placed = useMemo(() => layoutFrames(preview.pages, frames.store), [preview.pages, frames.store]);
  const entries = placed.map((item) => ({
    item,
    html: item.page === undefined ? undefined : preview.htmls[item.page],
  }));
  const currentKey = placed.some((item) => item.key === activeKey) ? activeKey : (placed[0]?.key ?? null);

  const focusKey = (key: string) => {
    const target = placed.find((item) => item.key === key);
    if (!target) return;
    setActiveKey(key);
    canvas.current?.focus({ x: target.x, y: 0, width: target.width, height: target.height });
  };

  const fitAll = () => {
    const first = placed[0];
    const last = placed[placed.length - 1];
    if (!first || !last) return;
    const height = Math.max(...placed.map((item) => item.height));
    canvas.current?.focus({ x: first.x, y: 0, width: last.x + last.width - first.x, height });
  };

  const addBlank = async () => {
    const dir = activeProject?.dir;
    if (!dir) return;
    try {
      const name = await pageCreate(dir);
      setPendingKey(`page:${name}`);
      preview.reload();
    } catch (error) {
      window.alert(String(error));
    }
  };

  const addUrl = () => setPendingKey(`url:${frames.addUrl()}`);

  useEffect(() => {
    if (pendingKey === null || !placed.some((item) => item.key === pendingKey)) return;
    focusKey(pendingKey);
    setPendingKey(null);
  }, [pendingKey, placed]);
  // Fit the active page once per project, so a fresh open shows the whole page instead of the 60% default view.
  const fittedDir = useRef<string | null>(null);
  useEffect(() => {
    const dir = activeProject?.dir ?? null;
    if (currentKey === null || fittedDir.current === dir) return;
    fittedDir.current = dir;
    focusKey(currentKey);
  }, [currentKey, activeProject?.dir]);
  const reloadPreview = preview.reload;
  const agentRunning = w.running;

  useEffect(() => {
    if (!agentRunning) reloadPreview();
  }, [agentRunning, reloadPreview]);

  const refreshStatus = () =>
    claudeStatus()
      .then(setStatus)
      .catch(() => setStatus(null));

  useEffect(() => {
    document.documentElement.dataset.platform = navigator.userAgent.includes("Mac")
      ? "mac"
      : "other";
    document.documentElement.dataset.tauri = isTauri() ? "1" : "0";
    void refreshStatus();
  }, []);

  useEffect(() => {
    localStorage.setItem(THEME_KEY, theme);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    apply();
    if (theme !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, sidebarOpen ? "1" : "0");
  }, [sidebarOpen]);

  useEffect(() => {
    localStorage.setItem(CHAT_WIDTH_KEY, String(chatWidth));
  }, [chatWidth]);

  useEffect(() => {
    saveProviders(providers);
  }, [providers]);

  const setPath = async (path: string | null) => {
    await setClaudePath(path);
    await refreshStatus();
  };

  const install = async () => {
    await installClaude();
    await refreshStatus();
  };

  useEffect(() => {
    setAttachThumbs((prev) => {
      const stale = Object.keys(prev).filter((name) => !w.attachments.includes(name));
      if (stale.length === 0) return prev;
      const next = { ...prev };
      for (const name of stale) {
        URL.revokeObjectURL(next[name]);
        delete next[name];
      }
      return next;
    });
  }, [w.attachments]);

  const handleAnnotateAttach = async ({ file, label, description }: AnnotateResult) => {
    const [stored] = await w.attach([file]);
    if (stored !== undefined) {
      const url = URL.createObjectURL(file);
      setAttachThumbs((prev) => ({ ...prev, [stored]: url }));
    }
    const note = description !== "" ? `[${label}] ${description}` : `[${label}]`;
    setAnnotateDraft({ nonce: Date.now(), text: note });
  };

  const canAnnotate = Boolean(activeProject && activeSession);
  useEffect(() => {
    if (!canAnnotate && annotateOpen) setAnnotateOpen(false);
  }, [canAnnotate, annotateOpen]);

  return (
    <div className="app">
      {sidebarOpen && (
        <Sidebar
          drafts={sidebarItems(workspace, "draft", workspace.active)}
          folders={sidebarItems(workspace, "folder", workspace.active)}
          rootName={ROOT_NAME}
          onOpen={w.openFile}
          onNewDraft={() => void w.createDraft()}
          onAddProject={() => setAddOpen(true)}
          onDelete={w.removeProject}
          onSettings={() => setAccountOpen((open) => !open)}
        />
      )}
      <div className="main">
        <TabStrip
          tabs={projectTabs(workspace)}
          activeId={workspace.active}
          sidebarOpen={sidebarOpen}
          initial={(status?.email ?? "?").charAt(0).toUpperCase()}
          accountOpen={accountOpen}
          onToggleSidebar={() => setSidebarOpen((open) => !open)}
          onActivate={w.openFile}
          onClose={w.closeFile}
          onNew={() => void w.createDraft()}
          onAccount={() => setAccountOpen((open) => !open)}
        />
        {activeProject && activeSession ? (
          <div className="workspace" ref={workspaceRef}>
            <Canvas ref={canvas} leftInset={24} onFitAll={fitAll}>
              <Frames
                pages={preview.pages}
                htmls={preview.htmls}
                store={frames.store}
                projectDir={activeProject.dir}
                onPreset={frames.setPreset}
                onUrl={frames.setUrl}
                onRemove={frames.removeUrl}
              />
            </Canvas>
            <div className="canvas-annotate-corner">
              <button
                type="button"
                className={annotateOpen ? "annotate-fab active" : "annotate-fab"}
                aria-label="Annotate elements, regions, and drawings"
                aria-pressed={annotateOpen}
                title="Annotate elements, regions, and drawings"
                onClick={() => setAnnotateOpen((open) => !open)}
              >
                <Icon name="annotate" size={16} />
              </button>
            </div>
            <PageDock
              entries={entries}
              activeKey={currentKey}
              leftInset={chatWidth + 28}
              onSelect={focusKey}
              onAddBlank={() => void addBlank()}
              onAddUrl={addUrl}
            />
            <ChatResizer
              width={chatWidth}
              min={CHAT_MIN}
              limit={() => Math.min(CHAT_MAX, (workspaceRef.current?.clientWidth ?? CHAT_MAX) - CANVAS_MIN)}
              onWidth={setChatWidth}
            />
            <ChatPane
              width={chatWidth}
              chat={activeSession.chat}
              sessions={sessionItems(workspace, activeProject.id)}
              activeSessionId={activeSession.id}
              running={w.running}
              blocked={w.blocked}
              status={status}
              selection={w.selection}
              providers={[CLAUDE_PROVIDER, ...providers]}
              effort={w.effort}
              permission={w.permission}
              usage={w.usage}
              attachments={w.attachments}
              externalThumbs={attachThumbs}
              annotateDraft={annotateDraft}
              onSelect={w.setSelection}
              onAddProvider={addProvider}
              onEffort={w.setEffort}
              onPermission={w.setPermission}
              onAttach={w.attach}
              onDetach={w.detach}
              onRefreshStatus={() => void refreshStatus()}
              onSend={w.send}
              onStop={w.stop}
              onNewSession={() => void w.newSession()}
              onSelectSession={w.selectSession}
              onAnswer={w.answer}
              onSubmitAnswers={w.submitAnswers}
              onSkip={w.skipQuestions}
            />
          </div>
        ) : (
          <div className="empty-workspace">
            <h2>Tidak ada proyek terbuka</h2>
            <p>Pilih proyek di sidebar, atau buat draft baru.</p>
            <button type="button" className="btn primary" onClick={() => void w.createDraft()}>
              Draft baru
            </button>
          </div>
        )}
      </div>
      {addOpen && (
        <AddProjectDialog
          onClose={() => setAddOpen(false)}
          onExisting={w.addFolder}
          onClone={w.cloneFolder}
          onNew={w.createFolder}
        />
      )}
      {accountOpen && (
        <AccountMenu
          status={status}
          theme={theme}
          onTheme={setTheme}
          onSetPath={setPath}
          onInstall={install}
          onClose={() => setAccountOpen(false)}
        />
      )}
      {annotateOpen && canAnnotate && (
        <AnnotateOverlay
          onClose={() => setAnnotateOpen(false)}
          onAttach={handleAnnotateAttach}
        />
      )}
    </div>
  );
}
