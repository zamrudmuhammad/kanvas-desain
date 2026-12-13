import { useState } from "react";
import { Icon } from "../icons";
import type { Step } from "./model";

/** How long a run took, as the "Worked for" line shows it: 42s, 2m 59s, 1h 4m 2s. */
export function formatWorked(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function WorkedRow({ startedAt, endedAt, steps }: { startedAt: number; endedAt: number; steps: Step[] }) {
  const [open, setOpen] = useState(false);
  const canOpen = steps.length > 0;

  return (
    <section className="worked">
      <div className="worked-head">
        <button
          type="button"
          className="worked-toggle"
          aria-expanded={open}
          disabled={!canOpen}
          onClick={() => setOpen((value) => !value)}
        >
          <span>Worked for {formatWorked(endedAt - startedAt)}</span>
          {canOpen && (
            <span className="worked-chevron" aria-hidden="true">
              <Icon name="chevronDown" size={14} />
            </span>
          )}
        </button>
        {open && (
          <button
            type="button"
            className="icon-btn small"
            aria-label="Copy steps"
            title="Copy steps"
            onClick={() => void navigator.clipboard.writeText(steps.map((step) => step.label).join("\n"))}
          >
            <Icon name="copy" size={14} />
          </button>
        )}
      </div>
      {open && (
        <ol className="worked-steps">
          {steps.map((step) => (
            <li key={step.id}>{step.label}</li>
          ))}
        </ol>
      )}
      <div className="worked-rule" />
    </section>
  );
}
