import type { ReactNode } from "react";
import { Icon } from "../icons";
import type { ChatItem } from "./model";

type MessageItem = Extract<ChatItem, { kind: "user" | "assistant" | "notice" }>;

const TIME = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit" });

export function Message({ item }: { item: MessageItem }) {
  if (item.kind === "notice") {
    return <Notice tone={item.tone}>{item.text}</Notice>;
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
      <p>{item.text}</p>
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
