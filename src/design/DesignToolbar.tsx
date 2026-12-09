import { useEffect, useRef, useState } from "react";
import { useLang } from "../i18n";
import type { DesignScene, DesignSelection, DesignTool } from "./scene";

export interface FramePreset {
  name: string;
  width: number;
  height: number;
}

export const FRAME_PRESET_GROUPS: { category: string; items: FramePreset[] }[] = [
  {
    category: "Web",
    items: [
      { name: "Desktop", width: 1440, height: 900 },
      { name: "Tablet", width: 768, height: 1024 },
      { name: "Mobile", width: 390, height: 844 },
    ],
  },
  {
    category: "Social Media",
    items: [
      { name: "Instagram Post", width: 1080, height: 1080 },
      { name: "Instagram Story", width: 1080, height: 1920 },
      { name: "LinkedIn / OG Banner", width: 1200, height: 628 },
      { name: "YouTube Thumbnail", width: 1280, height: 720 },
    ],
  },
];

interface DesignToolbarProps {
  tool: DesignTool;
  onToolChange: (tool: DesignTool) => void;
  onQuickAddFrame: (preset?: FramePreset) => void;
  scene: DesignScene;
  selection: DesignSelection;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onBeforeMutate: () => void;
  onChangeScene: (updater: (prev: DesignScene) => DesignScene) => void;
  onDuplicateSelection: () => void;
  onDeleteSelection: () => void;
}

const TOOLS: { id: DesignTool; label: string; keyHint: string }[] = [
  { id: "select", label: "Pilih", keyHint: "V" },
  { id: "frame", label: "Frame", keyHint: "F" },
  { id: "rect", label: "Kotak", keyHint: "R" },
  { id: "text", label: "Teks", keyHint: "T" },
];

function ToolIcon({ id }: { id: DesignTool | "undo" | "redo" | "addFrame" }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {id === "select" && <path d="M5 4l13 7-6 2-3 6-4-15z" />}
      {id === "frame" && <path d="M6 3v18M18 3v18M3 6h18M3 18h18" />}
      {id === "rect" && <rect x="4" y="5" width="16" height="14" rx="2" />}
      {id === "text" && <path d="M5 6h14M12 6v13M9 19h6" />}
      {id === "undo" && <path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />}
      {id === "redo" && <path d="M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />}
      {id === "addFrame" && <path d="M12 5v14M5 12h14" />}
    </svg>
  );
}

export function DesignToolbar({
  tool,
  onToolChange,
  onQuickAddFrame,
  scene,
  selection,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onBeforeMutate,
  onChangeScene,
  onDuplicateSelection,
  onDeleteSelection,
}: DesignToolbarProps) {
  const { tr } = useLang();
  const [frameMenuOpen, setFrameMenuOpen] = useState(false);
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!frameMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!toolbarRef.current?.contains(e.target as Node)) setFrameMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFrameMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [frameMenuOpen]);

  const single = selection.length === 1 ? selection[0] : null;
  const selectedFrame = single
    ? scene.frames.find((f) => f.id === single.frameId) ?? null
    : null;
  const selectedChild =
    single?.kind === "child" && selectedFrame
      ? selectedFrame.children.find((c) => c.id === single.childId) ?? null
      : null;

  const activeNode = selectedChild ?? selectedFrame;

  const updateSelected = (patch: Record<string, unknown>) => {
    if (!single) return;
    onBeforeMutate();
    onChangeScene((prev) => ({
      frames: prev.frames.map((f) => {
        if (f.id !== single.frameId) return f;
        if (single.kind === "frame") return { ...f, ...patch };
        return {
          ...f,
          children: f.children.map((c) =>
            c.id === single.childId ? ({ ...c, ...patch } as typeof c) : c,
          ),
        };
      }),
    }));
  };

  return (
    <>
      <div ref={toolbarRef} className="design-toolbar" role="toolbar" aria-label={tr("Design tools", "Alat desain")}>
        {TOOLS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={tool === item.id ? "design-tool-btn icon active" : "design-tool-btn icon"}
            aria-label={`${item.label} (${item.keyHint})`}
            data-tooltip={`${item.label} (${item.keyHint})`}
            aria-expanded={item.id === "frame" ? frameMenuOpen : undefined}
            onClick={() => {
              onToolChange(item.id);
              if (item.id === "frame") {
                setFrameMenuOpen((open) => !open);
              } else {
                setFrameMenuOpen(false);
              }
            }}
          >
            <ToolIcon id={item.id} />
          </button>
        ))}
        {frameMenuOpen && (
          <div className="design-frame-popover" role="menu" aria-label={tr("Frame templates", "Template frame")}>
            {FRAME_PRESET_GROUPS.map((group) => (
              <div key={group.category} className="design-frame-group">
                <div className="design-frame-cat">{group.category}</div>
                {group.items.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    role="menuitem"
                    className="design-frame-item"
                    onClick={() => {
                      onQuickAddFrame(preset);
                      setFrameMenuOpen(false);
                    }}
                  >
                    <span>{preset.name}</span>
                    <small>{`${preset.width}×${preset.height}`}</small>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
        <span className="design-toolbar-sep" />
        <button
          type="button"
          className="design-tool-btn icon"
          disabled={!canUndo}
          onClick={onUndo}
          aria-label="Undo (⌘/Ctrl+Z)"
          data-tooltip="Undo (⌘Z)"
        >
          <ToolIcon id="undo" />
        </button>
        <button
          type="button"
          className="design-tool-btn icon"
          disabled={!canRedo}
          onClick={onRedo}
          aria-label="Redo (⌘/Ctrl+Shift+Z)"
          data-tooltip="Redo (⌘⇧Z)"
        >
          <ToolIcon id="redo" />
        </button>
        <span className="design-toolbar-sep" />
        <button
          type="button"
          className="design-tool-btn icon primary"
          onClick={() => {
            setFrameMenuOpen(false);
            onQuickAddFrame();
          }}
          aria-label={tr("Add Design Frame", "Tambah Design Frame")}
          data-tooltip={tr("Add Design Frame", "Tambah Design Frame")}
        >
          <ToolIcon id="addFrame" />
        </button>
      </div>

      {activeNode ? (
        <div className="design-inspector" role="region" aria-label="Properti frame">
          <input
            type="text"
            className="design-insp-name"
            value={activeNode.name}
            aria-label="Nama"
            onChange={(e) => updateSelected({ name: e.target.value })}
          />
          <label className="design-insp-field">
            <span>W</span>
            <input
              type="number"
              min={16}
              value={Math.round(activeNode.width)}
              onChange={(e) => updateSelected({ width: Math.max(16, Number(e.target.value) || 16) })}
            />
          </label>
          <label className="design-insp-field">
            <span>H</span>
            <input
              type="number"
              min={16}
              value={Math.round(activeNode.height)}
              onChange={(e) => updateSelected({ height: Math.max(16, Number(e.target.value) || 16) })}
            />
          </label>
          <label className="design-insp-color" title="Warna">
            <input
              type="color"
              value={activeNode.fill}
              onChange={(e) => updateSelected({ fill: e.target.value })}
            />
          </label>
          {activeNode.type === "text" ? (
            <label className="design-insp-field">
              <span>Px</span>
              <input
                type="number"
                min={8}
                max={120}
                value={activeNode.fontSize}
                onChange={(e) =>
                  updateSelected({ fontSize: Math.max(8, Number(e.target.value) || 12) })
                }
              />
            </label>
          ) : (
            <label className="design-insp-field">
              <span>R</span>
              <input
                type="number"
                min={0}
                max={200}
                value={activeNode.radius}
                onChange={(e) =>
                  updateSelected({ radius: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </label>
          )}
          <button
            type="button"
            className="design-tool-btn"
            onClick={onDuplicateSelection}
            title="Duplikat (⌘/Ctrl+D)"
          >
            Duplikat
          </button>
          <button
            type="button"
            className="design-insp-del"
            onClick={onDeleteSelection}
            title="Hapus (Delete)"
          >
            Hapus
          </button>
        </div>
      ) : selection.length > 1 ? (
        <div className="design-inspector" role="region" aria-label="Multi seleksi">
          <span>{selection.length} objek dipilih</span>
          <button
            type="button"
            className="design-tool-btn"
            onClick={onDuplicateSelection}
            title="Duplikat (⌘/Ctrl+D)"
          >
            Duplikat
          </button>
          <button
            type="button"
            className="design-insp-del"
            onClick={onDeleteSelection}
            title="Hapus semua (Delete)"
          >
            Hapus
          </button>
        </div>
      ) : null}
    </>
  );
}
