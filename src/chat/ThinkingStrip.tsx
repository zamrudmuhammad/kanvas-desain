import { Icon } from "../icons";
import type { Step } from "./model";

/** Live steps while the agent is working. When the run ends, its steps move into the "Worked for" line. */
export function ThinkingStrip({ steps }: { steps: Step[] }) {
  return (
    <section className="thinking" aria-live="polite">
      <div className="thinking-head">
        <span className="thinking-label">
          <Icon name="sparkle" size={15} />
          Thinking...
        </span>
      </div>
      {steps.length > 0 && (
        <ol className="thinking-steps">
          {steps.map((step) => (
            <li key={step.id}>{step.label}</li>
          ))}
        </ol>
      )}
    </section>
  );
}
