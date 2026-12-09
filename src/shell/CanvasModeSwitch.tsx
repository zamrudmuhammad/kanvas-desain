import { useLayoutEffect, useRef, useState } from "react";
import { useLang } from "../i18n";
import { Icon } from "../icons";

export type CanvasMode = "frame" | "live";

interface CanvasModeSwitchProps {
  mode: CanvasMode;
  onChange: (mode: CanvasMode) => void;
  /** "full": horizontal, fills its container. "rail": vertical, icons only. */
  variant?: "full" | "rail";
  tabIndex?: number;
}

interface Indicator {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function CanvasModeSwitch({
  mode,
  onChange,
  variant = "full",
  tabIndex = 0,
}: CanvasModeSwitchProps) {
  const { tr, lang } = useLang();
  const ref = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState<Indicator | null>(null);
  const rail = variant === "rail";

  useLayoutEffect(() => {
    const container = ref.current;
    if (!container) return;
    const sync = () => {
      const activeBtn = container.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      if (!activeBtn || activeBtn.offsetWidth === 0) return;
      setIndicator({
        left: activeBtn.offsetLeft,
        top: activeBtn.offsetTop,
        width: activeBtn.offsetWidth,
        height: activeBtn.offsetHeight,
      });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(container);
    const activeBtn = container.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (activeBtn) ro.observe(activeBtn);
    return () => ro.disconnect();
  }, [mode, lang, variant]);

  const liveLabel = "Live Web";
  const frameLabel = tr("Design", "Desain");

  const tab = (value: CanvasMode, label: string, icon: "globe" | "frame") => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === value}
      aria-label={label}
      tabIndex={tabIndex}
      className={mode === value ? "canvas-mode-tab active" : "canvas-mode-tab"}
      data-tooltip={rail ? label : undefined}
      onClick={() => onChange(value)}
    >
      {rail ? (
        <Icon name={icon} size={16} />
      ) : (
        <>
          <Icon name={icon} size={14} />
          <span>{label}</span>
        </>
      )}
    </button>
  );

  return (
    <div
      ref={ref}
      className={rail ? "canvas-mode-slider rail" : "canvas-mode-slider full"}
      role="tablist"
      aria-orientation={rail ? "vertical" : "horizontal"}
      aria-label={tr("Canvas mode", "Mode kanvas")}
    >
      {indicator && (
        <span
          className="canvas-mode-indicator"
          aria-hidden="true"
          style={{
            width: indicator.width,
            height: indicator.height,
            transform: `translate(${indicator.left - 3}px, ${indicator.top - 3}px)`,
          }}
        />
      )}
      {tab("live", liveLabel, "globe")}
      {tab("frame", frameLabel, "frame")}
    </div>
  );
}
