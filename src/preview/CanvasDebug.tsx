import { useEffect, useRef, useState } from "react";
import { paintTiming, pageStats, pagesMode } from "./paintTiming";

interface View {
  x: number;
  y: number;
  scale: number;
}

interface CanvasDebugProps {
  /** The canvas camera: the latest view, read every frame. */
  latest: { current: View };
}

const MAX_LINES = 500;
const IDLE_MS = 300;
const SAMPLE_MS = 500;
const FPS_REFRESH_MS = 250;
const HIDDEN_KEY = "kanvas.debug.hidden";

const takePaintTiming = () => {
  const avg = paintTiming.count ? paintTiming.sum / paintTiming.count : 0;
  const result = `paint=${avg.toFixed(1)}/${paintTiming.max.toFixed(1)}ms`;
  paintTiming.sum = 0;
  paintTiming.max = 0;
  paintTiming.count = 0;
  return result;
};

const pad = (value: number, size = 2) => String(value).padStart(size, "0");
const stamp = () => {
  const now = new Date();
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}`;
};

/** What the page layer holds as textures, for the log. */
const textures = () =>
  `tex=${((pageStats.bytes + pageStats.sceneBytes) / 1048576).toFixed(0)}MB(${pageStats.pictures}p+${pageStats.tiles}t+${pageStats.scenes}s)`;

interface Burst {
  kind: "pan" | "zoom";
  start: number;
  windowStart: number;
  frames: number[];
  windowFrames: number[];
  inputs: number;
  windowInputs: number;
  gaps: number[];
  windowGaps: number[];
  scaleFrom: number;
  xyFrom: [number, number];
}

const stats = (frames: number[]) => {
  if (frames.length === 0) return { fps: 0, worst: 0, slow: 0, slower: 0 };
  const total = frames.reduce((sum, value) => sum + value, 0);
  return {
    fps: Math.round((frames.length * 1000) / total),
    worst: Math.round(Math.max(...frames)),
    slow: frames.filter((value) => value > 16.7).length,
    slower: frames.filter((value) => value > 33.4).length,
  };
};

/**
 * Debug panel: live FPS and a scrollable log of every pan and zoom (frame times, slow frames, input event rate and gaps,
 * transform mode). Copy puts the whole log on the clipboard so it can be pasted into a bug report.
 */
export function CanvasDebug({ latest }: CanvasDebugProps) {
  const enabled = localStorage.getItem("kanvas.debug") !== "0";
  const [fps, setFps] = useState(0);
  const [mode, setMode] = useState("idle");
  const [lines, setLines] = useState<string[]>([]);
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDDEN_KEY) === "1");
  const [copied, setCopied] = useState(false);
  const log = useRef<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  const push = (line: string) => {
    log.current.push(`[${stamp()}] ${line}`);
    if (log.current.length > MAX_LINES) log.current.splice(0, log.current.length - MAX_LINES);
  };

  useEffect(() => {
    let id = 0;
    let last = 0;
    let refresh = 0;
    let refreshFrames: number[] = [];
    let previous: View = { ...latest.current };
    let burst: Burst | null = null;
    let lastChange = 0;
    let lastInput = 0;
    let inputs = 0;
    let settledScale = latest.current.scale;
    const mode3d = () => document.querySelector<HTMLElement>(".canvas-world")?.style.transform.startsWith("translate3d") ? "3d" : "2d";

    const onInput = () => {
      const now = performance.now();
      inputs += 1;
      if (burst) {
        burst.inputs += 1;
        burst.windowInputs += 1;
        if (lastInput) {
          const gap = now - lastInput;
          burst.gaps.push(gap);
          burst.windowGaps.push(gap);
        }
      }
      lastInput = now;
    };
    window.addEventListener("wheel", onInput, { passive: true, capture: true });
    window.addEventListener("pointermove", onInput, { passive: true, capture: true });

    const sample = (b: Burst, now: number, label: string) => {
      const frames = stats(b.windowFrames);
      const gap = b.windowGaps.length ? Math.round(Math.max(...b.windowGaps)) : 0;
      const view = latest.current;
      push(
        `${b.kind.padEnd(4)} +${((now - b.start) / 1000).toFixed(1)}s ${label} fps=${frames.fps} worst=${frames.worst}ms slow>16=${frames.slow} slow>33=${frames.slower} in=${b.windowInputs} maxgap=${gap}ms ${takePaintTiming()} s=${view.scale.toFixed(3)} ${mode3d()}`,
      );
      b.windowStart = now;
      b.windowFrames = [];
      b.windowInputs = 0;
      b.windowGaps = [];
    };

    const finish = (b: Burst, now: number) => {
      const frames = stats(b.frames);
      const view = latest.current;
      const gap = b.gaps.length ? Math.round(Math.max(...b.gaps)) : 0;
      push(
        `END  ${b.kind} ${((now - b.start) / 1000).toFixed(2)}s frames=${b.frames.length} fps=${frames.fps} worst=${frames.worst}ms slow>16=${frames.slow} slow>33=${frames.slower} inputs=${b.inputs} maxgap=${gap}ms ${takePaintTiming()} scale ${b.scaleFrom.toFixed(3)}→${view.scale.toFixed(3)} d=(${Math.round(view.x - b.xyFrom[0])},${Math.round(view.y - b.xyFrom[1])}) ${textures()} ${mode3d()}`,
      );
      if (b.kind === "zoom") settledScale = view.scale;
    };

    const loop = (now: number) => {
      if (last) {
        const dt = now - last;
        refreshFrames.push(dt);
        if (now - refresh >= FPS_REFRESH_MS) {
          setFps(stats(refreshFrames).fps);
          refreshFrames = [];
          refresh = now;
          setLines((prev) => (prev.length === log.current.length ? prev : [...log.current]));
        }
        const view = latest.current;
        const moved = view.x !== previous.x || view.y !== previous.y;
        const zoomed = view.scale !== previous.scale;
        if (moved || zoomed) {
          lastChange = now;
          const kind = zoomed ? "zoom" : "pan";
          if (burst && burst.kind !== kind && kind === "zoom") {
            finish(burst, now);
            burst = null;
          }
          if (!burst) {
            burst = {
              kind,
              start: now,
              windowStart: now,
              frames: [],
              windowFrames: [],
              inputs: 0,
              windowInputs: 0,
              gaps: [],
              windowGaps: [],
              scaleFrom: previous.scale,
              xyFrom: [previous.x, previous.y],
            };
            push(`START ${kind} scale=${view.scale.toFixed(3)} x=${Math.round(view.x)} y=${Math.round(view.y)} ${mode3d()} settled=${settledScale.toFixed(3)}`);
            setMode(kind);
          }
        }
        if (burst) {
          burst.frames.push(dt);
          burst.windowFrames.push(dt);
          if (now - burst.windowStart >= SAMPLE_MS) sample(burst, now, "·");
          if (now - lastChange > IDLE_MS) {
            sample(burst, now, "last");
            finish(burst, now);
            burst = null;
            inputs = 0;
            setMode("idle");
          }
        }
        previous = { ...view };
      }
      last = now;
      id = requestAnimationFrame(loop);
    };
    if (log.current.length === 0) push(`debug on · dpr=${window.devicePixelRatio} · viewport=${window.innerWidth}x${window.innerHeight} · ${navigator.userAgent.replace(/^Mozilla\/5.0 /, "")}`);
    id = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("wheel", onInput, { capture: true });
      window.removeEventListener("pointermove", onInput, { capture: true });
    };
    // The recorder reads the camera through the ref, so it runs once for the life of the panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const element = list.current;
    if (element && follow.current) element.scrollTop = element.scrollHeight;
  }, [lines]);

  const copy = () => {
    const pages = document.querySelectorAll(".canvas-world .design-page").length;
    const header = `Kanvas debug log · pages=${pages} · ${textures()}`;
    void navigator.clipboard?.writeText([header, ...log.current].join("\n")).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    });
  };

  const clear = () => {
    log.current = [];
    setLines([]);
  };

  const toggle = () => {
    const next = !hidden;
    setHidden(next);
    localStorage.setItem(HIDDEN_KEY, next ? "1" : "0");
  };

  if (!enabled) return null;

  return (
    <div className={hidden ? "canvas-debug collapsed" : "canvas-debug"}>
      <div className="canvas-debug-head">
        <span className="canvas-debug-fps">{fps} fps</span>
        <span className={mode === "idle" ? "canvas-debug-mode" : "canvas-debug-mode active"}>{mode}</span>
        <span className="canvas-debug-spacer" />
        {!hidden && (
          <>
            <button
              type="button"
              onClick={() => {
                localStorage.setItem("kanvas.pages", { auto: "snapshot", snapshot: "scene", scene: "auto" }[pagesMode()]);
                location.reload();
              }}
              title="Cara halaman digambar: snapshot atau scene (dibaca dari DOM)"
            >
              {pagesMode()}
            </button>
            <button type="button" onClick={copy}>
              {copied ? "Disalin!" : "Copy"}
            </button>
            <button type="button" onClick={clear}>
              Clear
            </button>
          </>
        )}
        <button type="button" onClick={toggle} aria-label={hidden ? "Tampilkan log" : "Sembunyikan log"}>
          {hidden ? "▾" : "▴"}
        </button>
      </div>
      {!hidden && (
        <div
          ref={list}
          className="canvas-debug-log"
          onScroll={(event) => {
            const element = event.currentTarget;
            follow.current = element.scrollTop + element.clientHeight >= element.scrollHeight - 8;
          }}
        >
          {lines.map((line, index) => (
            <div key={index}>{line}</div>
          ))}
        </div>
      )}
    </div>
  );
}
