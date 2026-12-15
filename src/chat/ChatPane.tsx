import { useEffect, useMemo, useRef, useState } from "react";
import { projectReveal, type ClaudeStatus } from "../agent";
import { useLang } from "../i18n";
import { Icon } from "../icons";
import { useDismiss } from "./useDismiss";
import type { Effort, Permission } from "../models";
import type { Provider, Selection } from "../providers";
import { Composer, type AnnotateTag, type SelectedFrameInfo } from "./Composer";
import { Message, Notice } from "./Message";
import { QuestionDock } from "./QuestionDock";
import { ThinkingStrip } from "./ThinkingStrip";
import { WorkedRow } from "./WorkedRow";
import { displayChatTitle, type ChatState, type QuestionsItem } from "./model";
import type { QueuedMessage } from "../workspace/useWorkspace";
import type { UsageStats } from "./usage";

const STAMP = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function openQuestionsOf(items: ChatState["items"]): QuestionsItem | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item.kind === "questions" && item.status === "open") return item;
  }
  return null;
}

export interface SessionItem {
  id: string;
  title: string;
  updatedAt: number;
  running: boolean;
}

interface ChatPaneProps {
  width?: number;
  fullWidth?: boolean;
  side: "left" | "right";
  onToggleSide: () => void;
  projectDir: string;
  projectKind: "draft" | "folder";
  repoMode?: boolean;
  worktreeBranch?: string;
  onSelectCheckout?: () => void;
  onCreateWorktree?: () => Promise<void> | void;
  chat: ChatState;
  sessions: SessionItem[];
  activeSessionId: string;
  running: boolean;
  blocked: boolean;
  status: ClaudeStatus | null;
  selection: Selection;
  providers: Provider[];
  effort: Effort;
  permission: Permission;
  usage: UsageStats;
  attachments: string[];
  queued?: QueuedMessage[];
  selectedFrames?: SelectedFrameInfo[];
  onClearSelectedFrame?: () => void;
  externalThumbs?: Record<string, string>;
  hideComposer?: boolean;
  draft?: string;
  onDraftChange?: (value: string) => void;
  annotateTags?: AnnotateTag[];
  onAnnotateTagsChange?: (updater: (prev: AnnotateTag[]) => AnnotateTag[]) => void;
  annotateDraft?: {
    nonce: number;
    label: string;
    description: string;
    attachment?: string;
    photo?: string;
  } | null;
  onSelect: (selection: Selection) => void;
  onAddProvider: (provider: Provider) => void;
  onEffort: (effort: Effort) => void;
  onPermission: (permission: Permission) => void;
  onAttach: (files: File[]) => Promise<string[]>;
  onDetach: (name: string) => void;
  onRefreshStatus: () => void;
  onSend: (text: string, contextInfo?: string) => void;
  onSteer?: (text: string, contextInfo?: string) => void;
  onRetry?: () => void;
  onRemoveQueued?: (id: string) => void;
  onSendQueuedNow?: (id: string) => void;
  onStop: () => void;
  onNewSession: () => void;
  onSelectSession: (sessionId: string) => void;
  onRenameSession?: (title: string) => void;
  onGenerateTitle?: () => Promise<void>;
  onAnswer: (itemId: string, questionId: string, value: string) => void;
  onSubmitAnswers: (item: QuestionsItem, extra?: Record<string, string>) => void;
  onSaveAssets: (files: { file: File; role: string }[], folder: string) => Promise<{ path: string; role: string }[]>;
  onSkip: (itemId: string) => void;
}

export function ChatPane(props: ChatPaneProps) {
  const {
    width,
    fullWidth,
    side,
    onToggleSide,
    projectDir,
    projectKind,
    repoMode = false,
    worktreeBranch,
    onSelectCheckout,
    onCreateWorktree,
    chat,
    sessions,
    activeSessionId,
    running,
    blocked,
    status,
    selection,
    providers,
    effort,
    permission,
    usage,
    attachments,
    queued = [],
    selectedFrames,
    onClearSelectedFrame,
    externalThumbs,
    hideComposer = false,
    draft: controlledDraft,
    onDraftChange,
    annotateTags: controlledAnnotateTags,
    onAnnotateTagsChange,
    annotateDraft,
    onSelect,
    onAddProvider,
    onEffort,
    onPermission,
    onAttach,
    onDetach,
    onRefreshStatus,
    onSend,
    onSteer,
    onRetry,
    onRemoveQueued,
    onSendQueuedNow,
    onStop,
    onNewSession,
    onSelectSession,
    onRenameSession,
    onGenerateTitle,
    onAnswer,
    onSubmitAnswers,
    onSaveAssets,
    onSkip,
  } = props;
  const { tr } = useLang();
  const [internalDraft, setInternalDraft] = useState("");
  const [internalAnnotateTags, setInternalAnnotateTags] = useState<AnnotateTag[]>([]);
  const draft = controlledDraft ?? internalDraft;
  const setDraft = onDraftChange ?? setInternalDraft;
  const annotateTags = controlledAnnotateTags ?? internalAnnotateTags;
  const updateAnnotateTags = onAnnotateTagsChange ?? setInternalAnnotateTags;
  const [history, setHistory] = useState(false);
  const [folderMenu, setFolderMenu] = useState(false);
  const [hoveredTurn, setHoveredTurn] = useState<number | null>(null);
  const [showAllQueued, setShowAllQueued] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [generatingTitle, setGeneratingTitle] = useState(false);
  const folderMenuRef = useRef<HTMLDivElement>(null);
  const chatBodyRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  useDismiss(folderMenu, folderMenuRef, () => setFolderMenu(false));
  const ready = status?.installed === true && status.loggedIn;
  const openQuestions = openQuestionsOf(chat.items);

  const turns = useMemo(() => {
    const list: { id: string; userText: string; replyText: string }[] = [];
    for (const item of chat.items) {
      if (item.kind === "user") {
        list.push({ id: item.id, userText: item.text.trim(), replyText: "" });
      } else if (item.kind === "assistant" && list.length > 0 && !list[list.length - 1].replyText) {
        list[list.length - 1].replyText = item.text.replace(/[#*`>_]/g, "").trim();
      }
    }
    return list;
  }, [chat.items]);

  const scrollToTurn = (id: string) => {
    const el = chatBodyRef.current?.querySelector<HTMLElement>(`[data-turn-id="${id}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  useEffect(() => {
    if (!annotateDraft) return;
    setHistory(false);
    updateAnnotateTags((prev) => {
      if (prev.some((item) => item.id === annotateDraft.nonce)) return prev;
      return [
        ...prev,
        {
          id: annotateDraft.nonce,
          label: annotateDraft.label,
          description: annotateDraft.description.trim() || undefined,
          attachment: annotateDraft.attachment,
          photo: annotateDraft.photo,
        },
      ];
    });
  }, [annotateDraft]);

  const handleDetach = (name: string) => {
    updateAnnotateTags((prev) => prev.filter((item) => item.attachment !== name));
    onDetach(name);
  };

  /** The feedback sent with an annotation: what the user wrote, and where a photo they added goes. */
  const noteOf = (tag: AnnotateTag) =>
    [
      tag.description?.trim(),
      tag.photo
        ? tr(
            `Place the attached photo in the annotated area (${tag.label}).`,
            `Pasang foto terlampir di area anotasi (${tag.label}).`,
          )
        : "",
    ]
      .filter((part) => part)
      .join(" · ");

  /** Removes an annotation along with its picture and photo, so nothing of it is sent any more. */
  const removeAnnotation = (id: number) => {
    const tag = annotateTags.find((item) => item.id === id);
    updateAnnotateTags((prev) => prev.filter((item) => item.id !== id));
    for (const name of [tag?.attachment, tag?.photo]) if (name) onDetach(name);
  };

  const buildOutgoingPayload = () => {
    const annotateNote =
      annotateTags.length > 0
        ? `Anotasi elemen:\n${annotateTags
            .map((tag) => (noteOf(tag) ? `- ${tag.label}: ${noteOf(tag)}` : `- ${tag.label}`))
            .join("\n")}`
        : undefined;
    const contextParts = [...(selectedFrames ?? []).map((frame) => frame.promptInfo), annotateNote].filter(Boolean);
    const notesOnly = annotateTags.map(noteOf).filter(Boolean).join("\n");
    const message =
      draft.trim() !== ""
        ? draft
        : notesOnly || "Lihat anotasi elemen yang dilampirkan.";
    return {
      message,
      contextInfo: contextParts.length > 0 ? contextParts.join("\n") : undefined,
    };
  };

  const scrollToBottom = () => {
    requestAnimationFrame(() => {
      const el = chatBodyRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  };

  useEffect(() => {
    stickToBottomRef.current = true;
    scrollToBottom();
  }, [activeSessionId]);

  useEffect(() => {
    if (stickToBottomRef.current) scrollToBottom();
  }, [chat.items, chat.steps, running, queued.length, openQuestions?.id]);

  const dispatchComposer = (handler: (text: string, contextInfo?: string) => void) => {
    if (!ready || blocked || (draft.trim() === "" && annotateTags.length === 0)) return;
    const { message, contextInfo } = buildOutgoingPayload();
    stickToBottomRef.current = true;
    handler(message, contextInfo);
    setDraft("");
    updateAnnotateTags(() => []);
    scrollToBottom();
  };

  const submit = () => dispatchComposer(onSend);
  const handleSteer = () => dispatchComposer(onSteer ?? onSend);

  const editQueued = (item: QueuedMessage) => {
    setDraft(item.text);
    onRemoveQueued?.(item.id);
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed !== "" && trimmed !== chat.title) {
      onRenameSession?.(trimmed);
    }
  };

  const handleGenerateTitle = async () => {
    if (!onGenerateTitle || generatingTitle || running) return;
    setGeneratingTitle(true);
    try {
      await onGenerateTitle();
    } finally {
      setGeneratingTitle(false);
    }
  };

  return (
    <section
      className={fullWidth ? "chat repo-full" : "chat"}
      aria-label={tr("Conversation", "Percakapan")}
      style={width !== undefined ? { width } : undefined}
    >
      <header className="chat-header" data-tauri-drag-region>
        {history && (
          <button
            type="button"
            className="icon-btn"
            aria-label={tr("Back to chat", "Kembali ke chat")}
            data-tooltip={tr("Back to chat", "Kembali ke chat")}
            data-tooltip-align="left"
            onClick={() => setHistory(false)}
          >
            <Icon name="chevronLeft" size={16} />
          </button>
        )}
        {history ? (
          <span className="chat-title">{tr("Session history", "Riwayat sesi")}</span>
        ) : editingTitle ? (
          <input
            type="text"
            className="chat-title-input"
            value={titleDraft}
            autoFocus
            aria-label={tr("Session name", "Nama sesi")}
            onChange={(event) => setTitleDraft(event.target.value)}
            onBlur={commitTitle}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitTitle();
              } else if (event.key === "Escape") {
                setEditingTitle(false);
              }
            }}
          />
        ) : (
          <div className="chat-title-wrap">
            <button
              type="button"
              className="chat-title-btn"
              title={tr("Click to rename session", "Klik untuk ganti nama sesi")}
              onClick={() => {
                if (!onRenameSession) return;
                setTitleDraft(chat.title);
                setEditingTitle(true);
              }}
            >
              <span className="chat-title">
                {displayChatTitle(chat, tr("New chat", "Chat baru"))}
              </span>
            </button>
            {onGenerateTitle && chat.items.length > 0 && (
              <button
                type="button"
                className={generatingTitle ? "chat-title-ai-btn busy" : "chat-title-ai-btn"}
                aria-label={
                  running
                    ? tr("Wait for agent to finish", "Tunggu agen selesai")
                    : tr("Generate title with AI", "Buat nama sesi dengan AI")
                }
                data-tooltip={
                  running
                    ? tr("Wait for agent to finish", "Tunggu agen selesai")
                    : tr("Generate title with AI", "Buat nama sesi dengan AI")
                }
                disabled={running || generatingTitle}
                onClick={() => void handleGenerateTitle()}
              >
                <Icon name="sparkle" size={13} />
              </button>
            )}
          </div>
        )}
        <span className="chat-actions">
          {!history && (
            <button
              type="button"
              className="icon-btn"
              aria-label={side === "left" ? tr("Move agent right", "Pindah agen ke kanan") : tr("Move agent left", "Pindah agen ke kiri")}
              data-tooltip={side === "left" ? tr("Move agent right", "Pindah agen ke kanan") : tr("Move agent left", "Pindah agen ke kiri")}
              onClick={onToggleSide}
            >
              <Icon name={side === "left" ? "panelRight" : "panelLeft"} size={16} />
            </button>
          )}
          {!history && (
            <button
              type="button"
              className="icon-btn"
              aria-label={tr("Session history", "Riwayat sesi")}
              data-tooltip={tr("Session history", "Riwayat sesi")}
              onClick={() => setHistory(true)}
            >
              <Icon name="history" size={16} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label={tr("New session", "Sesi baru")}
            data-tooltip={tr("New session", "Sesi baru")}
            data-tooltip-align="right"
            onClick={() => {
              onNewSession();
              setHistory(false);
            }}
          >
            <Icon name="plus" />
          </button>
        </span>
      </header>

      <div className="chat-body-wrap">
        {!history && turns.length > 0 && (
          <nav
            className="chat-timeline"
            aria-label={tr("Conversation steps", "Langkah percakapan")}
            onMouseLeave={() => setHoveredTurn(null)}
          >
            {turns.map((turn, idx) => {
              const dist = hoveredTurn === null ? null : Math.abs(idx - hoveredTurn);
              return (
                <button
                  key={turn.id}
                  type="button"
                  className={hoveredTurn === idx ? "chat-timeline-tick active" : "chat-timeline-tick"}
                  data-dist={dist !== null && dist <= 2 ? String(dist) : undefined}
                  aria-label={turn.userText}
                  onMouseEnter={() => setHoveredTurn(idx)}
                  onFocus={() => setHoveredTurn(idx)}
                  onBlur={() => setHoveredTurn(null)}
                  onClick={() => scrollToTurn(turn.id)}
                >
                  <span className="chat-tick-line" />
                  {hoveredTurn === idx && (
                    <div className="chat-timeline-card" role="tooltip">
                      <strong>{turn.userText}</strong>
                      {turn.replyText && <p>{turn.replyText}</p>}
                    </div>
                  )}
                </button>
              );
            })}
          </nav>
        )}
        <div
          ref={chatBodyRef}
          className="chat-body"
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
          }}
        >
        {status?.installed === false && (
          <Notice tone="error">
            {tr("Claude CLI is not installed. Open the account menu to install it.", "Claude CLI belum terpasang. Buka menu akun untuk memasangnya.")}
          </Notice>
        )}
        {status?.installed === true && !status.loggedIn && (
          <Notice tone="error">
            {tr("Not signed in to Claude. Run ", "Belum login ke Claude. Jalankan ")}
            <code>claude</code>
            {tr(" in Terminal, then sign in.", " di Terminal, lalu login.")}
          </Notice>
        )}
        {blocked && (
          <Notice tone="info">
            {tr("Agent is busy in another session. Wait or stop it first.", "Agen sedang bekerja di sesi lain. Tunggu selesai atau hentikan dulu.")}
          </Notice>
        )}

        {history ? (
          sessions.length === 0 ? (
            <p className="session-empty">{tr("No sessions yet.", "Belum ada sesi.")}</p>
          ) : (
            <ul className="session-list">
              {sessions.map((session) => (
                <li key={session.id}>
                  <button
                    type="button"
                    className={
                      session.id === activeSessionId ? "session-item active" : "session-item"
                    }
                    onClick={() => {
                      onSelectSession(session.id);
                      setHistory(false);
                    }}
                  >
                    <span className="session-title">{session.title}</span>
                    <span className="session-meta">
                      {session.running ? tr("Running", "Sedang berjalan") : STAMP.format(session.updatedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : chat.items.length === 0 ? (
          <div className="welcome" aria-hidden="true">
            <svg
              className="welcome-pixel-mark"
              viewBox="0 0 9 9"
              width="72"
              height="72"
              shapeRendering="crispEdges"
            >
              <defs>
                <linearGradient
                  id="welcome-pixel-gradient"
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="9"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" className="welcome-pixel-stop-top" />
                  <stop offset="100%" className="welcome-pixel-stop-bottom" />
                </linearGradient>
              </defs>
              <g fill="url(#welcome-pixel-gradient)">
                <rect x="4" y="0" width="1" height="2" />
                <rect x="3" y="2" width="1" height="1" />
                <rect x="5" y="2" width="1" height="1" />
                <rect x="2" y="3" width="1" height="1" />
                <rect x="6" y="3" width="1" height="1" />
                <rect x="0" y="4" width="2" height="1" />
                <rect x="7" y="4" width="2" height="1" />
                <rect x="2" y="5" width="1" height="1" />
                <rect x="6" y="5" width="1" height="1" />
                <rect x="3" y="6" width="1" height="1" />
                <rect x="5" y="6" width="1" height="1" />
                <rect x="4" y="7" width="1" height="2" />
              </g>
            </svg>
          </div>
        ) : (
          chat.items.map((item) =>
            item.kind === "questions" ? null : item.kind === "user" ? (
              <div key={item.id} data-turn-id={item.id} className="chat-turn-anchor">
                <Message item={item} />
              </div>
            ) : item.kind === "worked" ? (
              <WorkedRow key={item.id} startedAt={item.startedAt} endedAt={item.at} steps={item.steps} />
            ) : (
              <Message key={item.id} item={item} onRetry={onRetry} />
            ),
          )
        )}

        {!history && running && <ThinkingStrip steps={chat.steps} />}

        {!history && queued.length > 0 && (() => {
          const COLLAPSE_LIMIT = 3;
          const hasOverflow = queued.length > COLLAPSE_LIMIT;
          const visibleQueued =
            hasOverflow && !showAllQueued ? queued.slice(0, COLLAPSE_LIMIT) : queued;
          return (
            <div className="queued-list" aria-label={tr("Queued messages", "Antrean pesan")}>
              {visibleQueued.map((item, idx) => (
                <div key={item.id} className="queued-item">
                  <div className="queued-card">
                    {item.attachments && item.attachments.length > 0 && (
                      <div className="queued-thumbs">
                        {item.attachments.map((name) => {
                          const src = externalThumbs?.[name];
                          return src ? (
                            <img key={name} src={src} alt={name} className="queued-thumb" />
                          ) : (
                            <span key={name} className="queued-file-chip">
                              <Icon name="file" size={11} />
                              {name}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <p className="queued-text">{item.text}</p>
                  </div>
                  <div className="queued-actions">
                    {onSendQueuedNow && (
                      <button
                        type="button"
                        className="queued-action-btn"
                        onClick={() => onSendQueuedNow(item.id)}
                      >
                        <Icon name="arrowUp" size={11} />
                        <span>{tr("Send now", "Kirim sekarang")}</span>
                        {idx === 0 && (
                          <span className="queued-keys" aria-hidden="true">
                            <kbd>⌃</kbd>
                            <kbd>↵</kbd>
                          </span>
                        )}
                      </button>
                    )}
                    {onRemoveQueued && (
                      <button
                        type="button"
                        className="queued-icon-btn"
                        aria-label={tr("Edit queued message", "Edit pesan antrean")}
                        data-tooltip={tr("Edit", "Edit")}
                        onClick={() => editQueued(item)}
                      >
                        <Icon name="edit" size={12} />
                      </button>
                    )}
                    {onRemoveQueued && (
                      <button
                        type="button"
                        className="queued-icon-btn"
                        aria-label={tr("Remove from queue", "Hapus dari antrean")}
                        data-tooltip={tr("Remove", "Hapus")}
                        onClick={() => onRemoveQueued(item.id)}
                      >
                        <Icon name="x" size={12} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {hasOverflow && (
                <button
                  type="button"
                  className="queued-toggle-btn"
                  onClick={() => setShowAllQueued((prev) => !prev)}
                >
                  <span>
                    {showAllQueued
                      ? tr("Show fewer", "Tampilkan lebih sedikit")
                      : tr(
                          `Show ${queued.length - COLLAPSE_LIMIT} more`,
                          `Tampilkan ${queued.length - COLLAPSE_LIMIT} lagi`,
                        )}
                  </span>
                  <Icon name={showAllQueued ? "chevronUp" : "chevronDown"} size={12} />
                </button>
              )}
            </div>
          );
        })()}
        </div>
      </div>

      <div className="chat-foot">
        {!history && openQuestions && (
          <QuestionDock
            key={openQuestions.id}
            item={openQuestions}
            onAnswer={onAnswer}
            onSubmit={onSubmitAnswers}
            onSaveAssets={onSaveAssets}
            onSkip={onSkip}
          />
        )}
        {!hideComposer && (
          <Composer
            value={draft}
            onChange={setDraft}
            onSubmit={submit}
            onSteer={handleSteer}
            onStop={onStop}
            running={running}
            disabled={!ready || blocked}
            selection={selection}
            providers={providers}
            effort={effort}
            permission={permission}
            onSelect={onSelect}
            onAddProvider={onAddProvider}
            onEffort={onEffort}
            onPermission={onPermission}
            usage={usage}
            onRefreshStatus={onRefreshStatus}
            attachments={attachments}
            annotateTags={annotateTags}
            selectedFrames={selectedFrames}
            onClearSelectedFrame={onClearSelectedFrame}
            externalThumbs={externalThumbs}
            focusNonce={annotateDraft?.nonce}
            onAttach={onAttach}
            onDetach={handleDetach}
            onRemoveAnnotate={removeAnnotation}
            onEditAnnotate={(id, text) =>
              updateAnnotateTags((prev) =>
                prev.map((item) => (item.id === id ? { ...item, description: text.trim() || undefined } : item)),
              )
            }
          />
        )}
        <div className="chat-project-bar" ref={folderMenuRef}>
          <div className="chat-project-anchor">
            <button
              type="button"
              className="chat-project-btn"
              aria-expanded={folderMenu}
              onClick={() => setFolderMenu((open) => !open)}
              title={projectDir}
            >
              <Icon name={worktreeBranch ? "gitBranch" : "folder"} size={13} />
              <span className="chat-project-name">
                {repoMode
                  ? worktreeBranch
                    ? `Worktree · ${worktreeBranch}`
                    : "Current checkout"
                  : projectDir.split(/[\\/]/).filter(Boolean).pop() || projectDir}
              </span>
            </button>
            {folderMenu && (
              <div className="chat-project-popover" role="dialog" aria-label={repoMode ? "Workspace" : "Info folder proyek"}>
                {repoMode && (
                  <>
                    <div className="chat-project-section-title">Workspace</div>
                    <button
                      type="button"
                      className={`chat-project-action${!worktreeBranch ? " active" : ""}`}
                      onClick={() => {
                        setFolderMenu(false);
                        onSelectCheckout?.();
                      }}
                    >
                      <Icon name="folder" size={13} />
                      <span>Current checkout</span>
                    </button>
                    <button
                      type="button"
                      className={`chat-project-action${worktreeBranch ? " active" : ""}`}
                      onClick={() => {
                        setFolderMenu(false);
                        void onCreateWorktree?.();
                      }}
                    >
                      <Icon name="gitBranch" size={13} />
                      <span>New worktree</span>
                    </button>
                    <div className="chat-project-divider" />
                  </>
                )}
                <div className="chat-project-path" title={projectDir}>
                  {projectDir.replace(/^\/Users\/[^/]+/, "~")}
                </div>
                <div className="chat-project-divider" />
                <button
                  type="button"
                  className="chat-project-action"
                  onClick={() => {
                    setFolderMenu(false);
                    void projectReveal(projectDir, "");
                  }}
                >
                  <Icon name="external" size={13} />
                  <span>Buka folder</span>
                </button>
              </div>
            )}
          </div>
          <span className="chat-project-meta">
            {repoMode ? (worktreeBranch ? "Worktree" : "Repo lokal") : projectKind === "draft" ? "Draft" : "Folder lokal"}
          </span>
        </div>
      </div>
    </section>
  );
}
