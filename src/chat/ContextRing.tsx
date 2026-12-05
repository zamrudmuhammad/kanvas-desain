import { useRef, useState } from "react";
import { Icon } from "../icons";
import { useDismiss } from "./useDismiss";
import { CONTEXT_LIMIT, type RateWindow, type UsageStats } from "./usage";

const RING = 2 * Math.PI * 8;

interface ContextRingProps {
  usage: UsageStats;
  onRefresh: () => void;
}

export function ContextRing({ usage, onRefresh }: ContextRingProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(open, root, () => setOpen(false));
  const percent = Math.min(100, Math.round((usage.contextTokens / CONTEXT_LIMIT) * 100));
  const cachePercent =
    usage.contextTokens === 0 ? 0 : Math.round((usage.cacheTokens / usage.contextTokens) * 100);

  return (
    <div className="context-wrap" ref={root}>
      <button
        type="button"
        className="context-btn"
        aria-label={`Konteks terpakai ${percent}%`}
        aria-expanded={open}
        title="Penggunaan konteks dan kuota"
        onClick={() => setOpen((next) => !next)}
      >
        <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
          <circle cx="11" cy="11" r="8" fill="none" stroke="var(--border)" strokeWidth="2.5" />
          <circle
            cx="11"
            cy="11"
            r="8"
            fill="none"
            stroke="var(--text)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={`${(percent / 100) * RING} ${RING}`}
            transform="rotate(-90 11 11)"
          />
        </svg>
      </button>
      {open && (
        <div className="context-pop" role="dialog" aria-label="Penggunaan">
          <div className="context-title">Context window</div>
          <div className="context-big">{percent}% used</div>
          <div className="context-sub">{formatTokens(usage.contextTokens)} / 1M tokens</div>
          <dl className="context-rows">
            <div>
              <dt>Tokens</dt>
              <dd>
                {formatTokens(usage.inputTokens)} ↑ · {formatTokens(usage.outputTokens)} ↓
              </dd>
            </div>
            <div>
              <dt>Cache (last reply)</dt>
              <dd>{cachePercent}%</dd>
            </div>
            <div>
              <dt>Cost</dt>
              <dd>${usage.cost.toFixed(2)}</dd>
            </div>
            <div>
              <dt>Tool calls</dt>
              <dd>{usage.toolCalls}</dd>
            </div>
          </dl>
          <div className="context-divider" />
          <div className="context-plan">
            <Icon name="sparkle" size={15} />
            <span>Claude</span>
            <button
              type="button"
              className="icon-btn small context-refresh"
              aria-label="Segarkan status"
              title="Segarkan status"
              onClick={onRefresh}
            >
              <Icon name="refresh" size={14} />
            </button>
          </div>
          <RateRow title="Session" windowInfo={usage.session} />
          <RateRow title="Weekly" windowInfo={usage.weekly} />
        </div>
      )}
    </div>
  );
}

function RateRow({ title, windowInfo }: { title: string; windowInfo: RateWindow | null }) {
  if (windowInfo === null) {
    return (
      <div className="rate-row">
        <div className="meter-head">
          <span>{title}</span>
          <span>Belum ada data</span>
        </div>
      </div>
    );
  }
  const percent = Math.round(windowInfo.utilization * 100);
  return (
    <div className="rate-row">
      <div className="meter-head">
        <span>{title}</span>
        <span>{percent}% used</span>
      </div>
      <div className="meter-bar">
        <div className="meter-fill" style={{ width: `${Math.min(100, percent)}%` }} />
      </div>
      <div className="meter-note">{resetLabel(windowInfo.resetsAt)}</div>
    </div>
  );
}

function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return `${count}`;
}

function resetLabel(resetsAt: number | null): string {
  if (resetsAt === null) return "";
  const remaining = resetsAt * 1000 - Date.now();
  if (remaining <= 0) return "Reset sebentar lagi";
  const minutes = Math.round(remaining / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  const span = days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  const when = new Date(resetsAt * 1000).toLocaleString(
    "id-ID",
    days > 0
      ? { weekday: "short", hour: "2-digit", minute: "2-digit" }
      : { hour: "2-digit", minute: "2-digit" },
  );
  return `Reset dalam ${span} · ${when}`;
}
