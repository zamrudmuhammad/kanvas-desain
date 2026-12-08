import { useEffect, useState } from "react";
import type { ClaudeStatus } from "../agent";
import { Icon } from "../icons";
import type { Effort, Permission } from "../models";
import type { Provider, Selection } from "../providers";
import { Composer } from "./Composer";
import { Message, Notice } from "./Message";
import { QuestionDock } from "./QuestionDock";
import { ThinkingStrip } from "./ThinkingStrip";
import type { ChatState, QuestionsItem } from "./model";
import type { UsageStats } from "./usage";

const SUGGESTIONS = [
  "Landing page untuk jasa desain interior",
  "Portofolio fotografer dengan galeri",
  "Halaman produk minuman lokal",
];

const STAMP = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function openQuestionsOf(items: ChatState["items"]): QuestionsItem | null {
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
  width: number;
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
  externalThumbs?: Record<string, string>;
  annotateDraft?: { nonce: number; text: string } | null;
  onSelect: (selection: Selection) => void;
  onAddProvider: (provider: Provider) => void;
  onEffort: (effort: Effort) => void;
  onPermission: (permission: Permission) => void;
  onAttach: (files: File[]) => Promise<string[]>;
  onDetach: (name: string) => void;
  onRefreshStatus: () => void;
  onSend: (text: string) => void;
  onStop: () => void;
  onNewSession: () => void;
  onSelectSession: (sessionId: string) => void;
  onAnswer: (itemId: string, questionId: string, value: string) => void;
  onSubmitAnswers: (item: QuestionsItem) => void;
  onSkip: (itemId: string) => void;
}

export function ChatPane(props: ChatPaneProps) {
  const {
    width,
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
    externalThumbs,
    annotateDraft,
    onSelect,
    onAddProvider,
    onEffort,
    onPermission,
    onAttach,
    onDetach,
    onRefreshStatus,
    onSend,
    onStop,
    onNewSession,
    onSelectSession,
    onAnswer,
    onSubmitAnswers,
    onSkip,
  } = props;
  const [draft, setDraft] = useState("");
  const [history, setHistory] = useState(false);
  const ready = status?.installed === true && status.loggedIn;
  const openQuestions = openQuestionsOf(chat.items);

  useEffect(() => {
    if (!annotateDraft) return;
    setHistory(false);
    setDraft((prev) =>
      prev.trim() === "" ? annotateDraft.text : `${prev.trimEnd()}\n${annotateDraft.text}`,
    );
  }, [annotateDraft]);

  const submit = () => {
    if (!ready || running || blocked || draft.trim() === "") return;
    onSend(draft);
    setDraft("");
  };

  return (
    <section className="chat" aria-label="Percakapan" style={{ width }}>
      <header className="chat-header">
        {history && (
          <button
            type="button"
            className="icon-btn"
            aria-label="Kembali ke chat"
            title="Kembali ke chat"
            onClick={() => setHistory(false)}
          >
            <Icon name="chevronLeft" size={16} />
          </button>
        )}
        <span className="chat-title">{history ? "Riwayat sesi" : chat.title}</span>
        <span className="chat-actions">
          {!history && (
            <button
              type="button"
              className="icon-btn"
              aria-label="Riwayat sesi"
              title="Riwayat sesi"
              onClick={() => setHistory(true)}
            >
              <Icon name="history" size={16} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label="Sesi baru"
            title="Sesi baru"
            onClick={() => {
              onNewSession();
              setHistory(false);
            }}
          >
            <Icon name="plus" />
          </button>
        </span>
      </header>

      <div className="chat-body">
        {status?.installed === false && (
          <Notice tone="error">
            Claude CLI belum terpasang. Buka menu akun untuk memasangnya.
          </Notice>
        )}
        {status?.installed === true && !status.loggedIn && (
          <Notice tone="error">
            Belum login ke Claude. Jalankan <code>claude</code> di Terminal, lalu login.
          </Notice>
        )}
        {blocked && (
          <Notice tone="info">Agen sedang bekerja di sesi lain. Tunggu selesai atau hentikan dulu.</Notice>
        )}

        {history ? (
          sessions.length === 0 ? (
            <p className="session-empty">Belum ada sesi.</p>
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
                      {session.running ? "Sedang berjalan" : STAMP.format(session.updatedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : chat.items.length === 0 ? (
          <div className="welcome">
            <h2>Jelaskan situs yang ingin Anda buat</h2>
            <p>Agen menanyakan hal penting dulu, lalu menulis halaman di pratinjau.</p>
            <div className="chips">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="chip"
                  onClick={() => setDraft(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          chat.items.map((item) =>
            item.kind === "questions" ? null : <Message key={item.id} item={item} />,
          )
        )}

        {!history && (running || chat.steps.length > 0) && (
          <ThinkingStrip steps={chat.steps} running={running} />
        )}
      </div>

      <div className="chat-foot">
        {!history && openQuestions && (
          <QuestionDock
            key={openQuestions.id}
            item={openQuestions}
            onAnswer={onAnswer}
            onSubmit={onSubmitAnswers}
            onSkip={onSkip}
          />
        )}
        <Composer
          value={draft}
          onChange={setDraft}
          onSubmit={submit}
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
          externalThumbs={externalThumbs}
          focusNonce={annotateDraft?.nonce}
          onAttach={onAttach}
          onDetach={onDetach}
        />
      </div>
    </section>
  );
}
