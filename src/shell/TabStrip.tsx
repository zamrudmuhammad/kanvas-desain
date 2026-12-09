import { CanvasModeSwitch, type CanvasMode } from "./CanvasModeSwitch";

interface TabStripProps {
  showCanvasMode: boolean;
  canvasMode: CanvasMode;
  onCanvasMode: (mode: CanvasMode) => void;
  projectTitle: string | null;
}

/** Top strip above the workspace: mode switch on the left, project title centered. */
export function TabStrip({ showCanvasMode, canvasMode, onCanvasMode, projectTitle }: TabStripProps) {
  return (
    <header className="tabstrip" data-tauri-drag-region>
      <div className="tabstrip-left" data-tauri-drag-region>
        {showCanvasMode && <CanvasModeSwitch mode={canvasMode} onChange={onCanvasMode} />}
      </div>
      <div className="tabstrip-center" data-tauri-drag-region>
        {projectTitle && (
          <span className="tabstrip-title" data-tauri-drag-region>
            {projectTitle}
          </span>
        )}
      </div>
      <div className="tabstrip-right" data-tauri-drag-region />
    </header>
  );
}
