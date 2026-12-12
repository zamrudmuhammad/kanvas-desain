import type { ReactNode } from "react";
import { Icon } from "../icons";
import { ActivityDots } from "./ActivityDots";

interface TabStripProps {
  /** Name of the open project. */
  title: string | null;
  /** Folder the app is working in, when it differs from the project name. */
  folder: string | null;
  /** Opens the project folder (the parent of the work folder) in the system file manager. */
  onOpenProject: () => void;
  /** Opens the work folder in the system file manager. */
  onOpenFolder: () => void;
  toolsRef: (el: HTMLDivElement | null) => void;
  /** Canvas mode switch, shown at the start of the tools slot so it stays visible in Design too. */
  modeSwitch?: ReactNode;
  /** Optional actions on the far right of the header (e.g., Repo panel toggle or Turn into Project). */
  rightSlot?: ReactNode;
  /** Width of the chat column under this strip; null when no chat column is shown. */
  chatWidth: number | null;
  chatSide: "left" | "right";
  /** True while the agent is working on this project. */
  running: boolean;
}

/**
 * Top strip above the workspace. Its columns line up with the workspace: the project name
 * sits over the chat column and the tools slot over the preview.
 */
export function TabStrip({
  title,
  folder,
  onOpenProject,
  onOpenFolder,
  toolsRef,
  modeSwitch,
  rightSlot,
  chatWidth,
  chatSide,
  running,
}: TabStripProps) {
  const chatRight = chatWidth !== null && chatSide === "right";
  return (
    <header className={chatRight ? "tabstrip chat-right" : "tabstrip"} data-tauri-drag-region>
      <div
        className="tabstrip-left"
        style={chatWidth !== null ? { flex: `0 0 ${chatWidth}px` } : undefined}
        data-tauri-drag-region
      >
        {modeSwitch && (
          <div className="tabstrip-mode" data-tauri-drag-region>
            {modeSwitch}
          </div>
        )}
        {title && (
          <button
            type="button"
            className="tabstrip-project"
            data-tooltip="Buka di Finder"
            data-tooltip-align="left"
            aria-label={`Buka folder project ${title} di Finder`}
            onClick={onOpenProject}
          >
            <Icon name="folder" size={15} />
            <span className="tabstrip-title">{title}</span>
          </button>
        )}
        {folder && (
          <span className="tabstrip-sep" aria-hidden="true" data-tauri-drag-region>
            /
          </span>
        )}
        {folder && (
          <button
            type="button"
            className="tabstrip-folder"
            data-tooltip="Buka di Finder"
            data-tooltip-align="left"
            aria-label={`Buka folder ${folder} di Finder`}
            onClick={onOpenFolder}
          >
            <span className="tabstrip-folder-text">{folder}</span>
          </button>
        )}
        {title && <ActivityDots running={running} />}
      </div>
      {/* Tauri's drag region is per element, not inherited: every wrapper that fills space in the bar carries it (the buttons inside do not). */}
      <div className="tabstrip-tools" data-tauri-drag-region>
        <div className="tabstrip-slot" ref={toolsRef} data-tauri-drag-region />
        {rightSlot && (
          <div className="tabstrip-right-actions" data-tauri-drag-region>
            {rightSlot}
          </div>
        )}
      </div>
    </header>
  );
}
