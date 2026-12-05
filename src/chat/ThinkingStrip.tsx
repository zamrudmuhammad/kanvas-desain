import { useState } from "react";
import { Icon } from "../icons";
import type { Step } from "./model";

export function ThinkingStrip({ steps, running }: { steps: Step[]; running: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const visible = running || expanded ? steps : steps.slice(-1);
  const count = steps.length === 1 ? "1 step completed" : `${steps.length} steps completed`;

  return (
    <section className="thinking" aria-live="polite">
      <div className="thinking-head">
        <span className="thinking-label">
          <Icon name="sparkle" size={15} />
          {running ? "Thinking..." : count}
        </span>
        <span className="thinking-actions">
          {!running && steps.length > 1 && (
            <button type="button" className="link-btn" onClick={() => setExpanded((value) => !value)}>
              {expanded ? "Hide" : "Show all"}
            </button>
          )}
          {steps.length > 0 && (
            <button
              type="button"
              className="icon-btn small"
              aria-label="Copy steps"
              title="Copy steps"
              onClick={() =>
                void navigator.clipboard.writeText(steps.map((step) => step.label).join("\n"))
              }
            >
              <Icon name="copy" size={14} />
            </button>
          )}
        </span>
      </div>
      {visible.length > 0 && (
        <ol className="thinking-steps">
          {visible.map((step) => (
            <li key={step.id}>{step.label}</li>
          ))}
        </ol>
      )}
    </section>
  );
}
