import { useRef, useState } from "react";
import { BrandLogo, Icon } from "../icons";

interface NewCanvasViewProps {
  onSubmitPrompt: (prompt: string) => void;
  onBlankCanvas: () => void;
  onAllCanvases: () => void;
}

const SUGGESTIONS = [
  "Design a clean SaaS dashboard for a solar energy monitoring startup",
  "Design a mobile onboarding flow for a coffee subscription app",
];

export function NewCanvasView({
  onSubmitPrompt,
  onBlankCanvas,
  onAllCanvases,
}: NewCanvasViewProps) {
  const [prompt, setPrompt] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const submit = () => {
    const text = prompt.trim();
    if (!text) return;
    onSubmitPrompt(text);
  };

  return (
    <div className="nc-page">
      <div aria-hidden="true" />
      <div className="nc-center">
        <BrandLogo className="nc-logo" size={44} />
        <h1 className="nc-tagline">design. build. create.</h1>
        <span className="nc-pill">New Canvas</span>

        <div className="nc-box">
          <textarea
            ref={inputRef}
            className="nc-input"
            rows={3}
            autoFocus
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe what you want to design..."
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="nc-box-foot">
            <button
              type="button"
              className="nc-foot-btn"
              onClick={onBlankCanvas}
              title="Start with a blank canvas"
            >
              <Icon name="plus" size={14} />
              <span>Blank</span>
            </button>
            <button
              type="button"
              className="nc-send"
              disabled={!prompt.trim()}
              aria-label="Create and design"
              onClick={submit}
            >
              <Icon name="arrowUp" size={15} />
            </button>
          </div>
        </div>

        <div className="nc-quick">
          <button type="button" className="nc-quick-btn" onClick={onBlankCanvas}>
            <Icon name="frame" size={14} />
            <span>Go to Canvas</span>
          </button>
          <button type="button" className="nc-quick-btn" onClick={onAllCanvases}>
            <Icon name="layout" size={14} />
            <span>All Canvases</span>
          </button>
        </div>
      </div>

      <div className="nc-suggestions">
        {SUGGESTIONS.map((text) => (
          <button
            key={text}
            type="button"
            className="nc-suggestion"
            onClick={() => {
              setPrompt(text);
              inputRef.current?.focus();
            }}
          >
            <span>{text}</span>
            <span aria-hidden="true">→</span>
          </button>
        ))}
      </div>
    </div>
  );
}
