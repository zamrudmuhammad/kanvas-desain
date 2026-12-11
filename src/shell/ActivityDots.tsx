const CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
/** Clockwise lap around the 3×3 grid (center cell 4 is skipped). */
const RING_ORDER = [0, 1, 2, 5, 8, 7, 6, 3];
const STEP_MS = 100;

interface ActivityDotsProps {
  running: boolean;
}

/** 3×3 dot grid: still when idle, one dot chasing around the ring while the agent is running. */
export function ActivityDots({ running }: ActivityDotsProps) {
  if (!running) {
    return (
      <span className="dot-grid dot-grid-idle" aria-hidden="true">
        {CELLS.map((cell) => (
          <span key={cell} />
        ))}
      </span>
    );
  }
  return (
    <span className="dot-grid dot-grid-running" role="img" aria-label="Sedang berjalan">
      {CELLS.map((cell) => {
        const step = RING_ORDER.indexOf(cell);
        return (
          <span
            key={cell}
            aria-hidden="true"
            style={
              step === -1
                ? undefined
                : { animationDelay: `-${((RING_ORDER.length - step) % RING_ORDER.length) * STEP_MS}ms` }
            }
          />
        );
      })}
    </span>
  );
}
