import { useEffect, useState } from "react";
import { Icon } from "../icons";
import { useInlinedHtml } from "../preview/assetInline";
import { prepareFrameHtml } from "../preview/motion";

interface Slide {
  key: string;
  file: string;
  html: string;
  width: number;
  height: number;
}

interface PresentationProps {
  name: string;
  slides: Slide[];
  onClose: () => void;
}

/**
 * A deck shown full screen, one slide at a time, each at its own size scaled to fit the screen. Arrow keys, space and clicks on
 * either side move through it, Escape leaves.
 */
export function Presentation({ name, slides, onClose }: PresentationProps) {
  const [index, setIndex] = useState(0);
  const [view, setView] = useState({ width: window.innerWidth, height: window.innerHeight });
  const last = slides.length - 1;
  const go = (to: number) => setIndex(Math.max(0, Math.min(last, to)));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(event.key)) setIndex((i) => Math.min(last, i + 1));
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(event.key)) setIndex((i) => Math.max(0, i - 1));
      else if (event.key === "Home") setIndex(0);
      else if (event.key === "End") setIndex(last);
      else return;
      event.preventDefault();
    };
    const onResize = () => setView({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [last, onClose]);

  const slide = slides[index];
  const slideHtml = useInlinedHtml(slide?.html);
  if (!slide) return null;
  const scale = Math.min(view.width / slide.width, view.height / slide.height);
  return (
    <div
      className="present"
      role="dialog"
      aria-label={`Presenting ${name}`}
      onPointerDown={(event) => {
        if ((event.target as Element).closest(".present-bar")) return;
        const left = event.clientX < view.width / 3;
        go(index + (left ? -1 : 1));
      }}
    >
      <iframe
        key={slide.key}
        title={slide.file}
        className="present-slide"
        srcDoc={prepareFrameHtml(slideHtml ?? "")}
        sandbox="allow-scripts allow-same-origin"
        style={{
          width: slide.width,
          height: slide.height,
          transform: `translate(-50%, -50%) scale(${scale})`,
        }}
      />
      <div className="present-bar">
        <span>
          {index + 1} / {slides.length} · {slide.file}
        </span>
        <button type="button" aria-label="Exit presentation" onClick={onClose}>
          <Icon name="x" size={16} />
        </button>
      </div>
    </div>
  );
}
