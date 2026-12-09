import { useEffect, useRef, useState } from "react";
import { MarkdownText } from "../chat/MarkdownText";
import type { ChatItem } from "../chat/model";
import { useLang } from "../i18n";

interface DesignTurnToastProps {
  sessionId: string;
  items: ChatItem[];
  running: boolean;
  onProgress?: (value: number | null) => void;
}

const AUTO_HIDE_MS = 6500;
const FADE_MS = 320;

function lastUserItem(items: ChatItem[]): Extract<ChatItem, { kind: "user" }> | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind === "user") return item;
  }
  return null;
}

export function DesignTurnToast({ sessionId, items, running, onProgress }: DesignTurnToastProps) {
  const { tr } = useLang();
  const [visibleTurnId, setVisibleTurnId] = useState<string | null>(null);
  const [fading, setFading] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [progress, setProgress] = useState(0);

  const knownSessionRef = useRef(sessionId);
  const knownUserIdRef = useRef<string | null>(lastUserItem(items)?.id ?? null);

  useEffect(() => {
    if (knownSessionRef.current !== sessionId) {
      knownSessionRef.current = sessionId;
      knownUserIdRef.current = lastUserItem(items)?.id ?? null;
      setVisibleTurnId(null);
      setFading(false);
      setProgress(0);
      return;
    }

    const latestUser = lastUserItem(items);
    if (latestUser && latestUser.id !== knownUserIdRef.current) {
      knownUserIdRef.current = latestUser.id;
      setVisibleTurnId(latestUser.id);
      setFading(false);
      setProgress(0);
    }
  }, [sessionId, items]);

  useEffect(() => {
    if (!visibleTurnId || running || hovered || fading) return;
    let raf = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      let done = false;
      setProgress((prev) => {
        const next = Math.min(1, prev + dt / AUTO_HIDE_MS);
        if (next >= 1) done = true;
        return next;
      });
      if (done) {
        setFading(true);
      } else {
        raf = requestAnimationFrame(tick);
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [visibleTurnId, running, hovered, fading]);

  useEffect(() => {
    if (!fading) return;
    const timer = window.setTimeout(() => {
      setVisibleTurnId(null);
      setFading(false);
      setProgress(0);
    }, FADE_MS);
    return () => window.clearTimeout(timer);
  }, [fading]);

  useEffect(() => {
    onProgress?.(visibleTurnId && !running ? progress : null);
  }, [visibleTurnId, running, progress, onProgress]);

  if (!visibleTurnId) return null;

  const userIdx = items.findIndex((item) => item.id === visibleTurnId);
  if (userIdx < 0) return null;
  const userItem = items[userIdx];
  if (userItem.kind !== "user") return null;

  const tail = items.slice(userIdx + 1);
  const replyParts = tail
    .filter((item): item is Extract<ChatItem, { kind: "assistant" | "notice" }> =>
      item.kind === "assistant" || item.kind === "notice",
    )
    .map((item) => item.text.trim())
    .filter(Boolean);
  const replyText = replyParts.join("\n\n");

  return (
    <div
      className={fading ? "design-turn-toast fading" : "design-turn-toast"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      role="status"
      aria-live="polite"
    >
      <div className="design-turn-user">{userItem.text}</div>
      {(running || replyText !== "") && (
        <div className="design-turn-agent">
          <div className="design-turn-agent-body">
            {replyText !== "" ? (
              <MarkdownText text={replyText} />
            ) : (
              <span className="design-turn-thinking">
                {tr("Thinking…", "Sedang memproses…")}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
