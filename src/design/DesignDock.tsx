import type { DesignFrameNode, DesignSelection } from "./scene";

interface DesignDockProps {
  frames: DesignFrameNode[];
  selection: DesignSelection;
  leftInset: number;
  onSelectFrame: (frame: DesignFrameNode) => void;
  onAddFrame: () => void;
}

const THUMB_MAX_W = 88;
const THUMB_MAX_H = 56;

export function DesignDock({
  frames,
  selection,
  leftInset,
  onSelectFrame,
  onAddFrame,
}: DesignDockProps) {
  const activeFrameId = selection[0]?.frameId ?? null;
  const activeIndex = frames.findIndex((f) => f.id === activeFrameId);

  return (
    <div className="page-dock" style={{ left: leftInset }}>
      <div className="page-strip" role="list" aria-label="Daftar Frame Desain">
        {frames.map((frame, index) => {
          const ratio = Math.min(THUMB_MAX_W / Math.max(1, frame.width), THUMB_MAX_H / Math.max(1, frame.height));
          const w = Math.max(36, Math.round(frame.width * ratio));
          const h = Math.max(28, Math.round(frame.height * ratio));
          const isActive = frame.id === activeFrameId;
          return (
            <button
              key={frame.id}
              type="button"
              role="listitem"
              className={isActive ? "page-thumb active" : "page-thumb"}
              aria-current={isActive ? "true" : undefined}
              title={`${frame.name} (${Math.round(frame.width)}×${Math.round(frame.height)})`}
              onClick={() => onSelectFrame(frame)}
            >
              <span
                className="page-thumb-frame"
                style={{
                  width: w,
                  height: h,
                  background: frame.fill,
                  borderColor: frame.stroke ?? "#e4e4e7",
                }}
              />
              <span className="page-thumb-label">{index + 1}</span>
            </button>
          );
        })}
      </div>
      <div className="page-add">
        <button
          type="button"
          className="page-add-btn"
          aria-label="Tambah Design Frame"
          title="Tambah Design Frame"
          onClick={onAddFrame}
        >
          +
        </button>
      </div>
      {frames.length > 0 && (
        <span className="page-count">
          {activeIndex >= 0 ? activeIndex + 1 : 0}/{frames.length}
        </span>
      )}
    </div>
  );
}
