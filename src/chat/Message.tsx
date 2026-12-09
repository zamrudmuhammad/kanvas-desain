import type { ReactNode } from "react";
import { Icon } from "../icons";
import { MarkdownText } from "./MarkdownText";
import type { ChatItem } from "./model";

type MessageItem = Extract<ChatItem, { kind: "user" | "assistant" | "notice" }>;

const TIME = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit" });

export function Message({ item, onRetry }: { item: MessageItem; onRetry?: () => void }) {
  if (item.kind === "notice") {
    return (
      <Notice tone={item.tone}>
        <span>{item.text}</span>
        {item.tone === "error" && item.retryable && onRetry && (
          <button type="button" className="notice-retry-btn" onClick={onRetry}>
            <Icon name="refresh" size={12} />
            Try again
          </button>
        )}
      </Notice>
    );
  }
  if (item.kind === "user") {
    return (
      <div className="msg msg-user">
        <div className="bubble">{item.text}</div>
      </div>
    );
  }
  return (
    <div className="msg msg-assistant">
      <MarkdownText text={item.text} />
      <div className="msg-meta">
        <span>{TIME.format(item.at)}</span>
        <button
          type="button"
          className="icon-btn small"
          aria-label="Salin"
          title="Salin"
          onClick={() => void navigator.clipboard.writeText(item.text)}
        >
          <Icon name="copy" size={14} />
        </button>
      </div>
    </div>
  );
}

export function Notice({ tone, children }: { tone: "error" | "info"; children: ReactNode }) {
  return (
    <div className={`notice ${tone}`} role={tone === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}
