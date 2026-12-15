export type DesignTool = "select" | "frame" | "rect" | "text";

export interface RectNode {
  id: string;
  type: "rect";
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  stroke?: string;
  radius: number;
}

export interface TextNode {
  id: string;
  type: "text";
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fontSize: number;
  fontWeight: number;
  fill: string;
}

export type DesignChildNode = RectNode | TextNode;

export interface DesignFrameNode {
  id: string;
  type: "frame";
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  stroke?: string;
  radius: number;
  children: DesignChildNode[];
}

export interface DesignScene {
  frames: DesignFrameNode[];
}

export type SelectionItem =
  | { kind: "frame"; frameId: string }
  | { kind: "child"; frameId: string; childId: string };

export type DesignSelection = SelectionItem[];

const STORAGE_KEY = "kanvas.design.v1";

export const EMPTY_SCENE: DesignScene = { frames: [] };

export function nextId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

export function sameSelItem(a: SelectionItem, b: SelectionItem): boolean {
  if (a.kind !== b.kind || a.frameId !== b.frameId) return false;
  return a.kind === "frame" ? true : b.kind === "child" && a.childId === b.childId;
}

export function hasSelItem(selection: DesignSelection, item: SelectionItem): boolean {
  return selection.some((s) => sameSelItem(s, item));
}

export function toggleSelItem(selection: DesignSelection, item: SelectionItem): DesignSelection {
  return hasSelItem(selection, item)
    ? selection.filter((s) => !sameSelItem(s, item))
    : [...selection, item];
}

export function getItemRect(
  scene: DesignScene,
  item: SelectionItem,
): { x: number; y: number; width: number; height: number } | null {
  const frame = scene.frames.find((f) => f.id === item.frameId);
  if (!frame) return null;
  if (item.kind === "frame") {
    return { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
  }
  const child = frame.children.find((c) => c.id === item.childId);
  if (!child) return null;
  return { x: frame.x + child.x, y: frame.y + child.y, width: child.width, height: child.height };
}

export function deleteSelectedItems(scene: DesignScene, selection: DesignSelection): DesignScene {
  const frameIds = new Set(selection.filter((s) => s.kind === "frame").map((s) => s.frameId));
  return {
    frames: scene.frames
      .filter((f) => !frameIds.has(f.id))
      .map((f) => {
        const childIds = new Set(
          selection
            .filter((s): s is Extract<SelectionItem, { kind: "child" }> => s.kind === "child" && s.frameId === f.id)
            .map((s) => s.childId),
        );
        if (childIds.size === 0) return f;
        return { ...f, children: f.children.filter((c) => !childIds.has(c.id)) };
      }),
  };
}

export function nudgeSelectedItems(
  scene: DesignScene,
  selection: DesignSelection,
  dx: number,
  dy: number,
): DesignScene {
  const frameIds = new Set(selection.filter((s) => s.kind === "frame").map((s) => s.frameId));
  return {
    frames: scene.frames.map((f) => {
      if (frameIds.has(f.id)) {
        return { ...f, x: Math.round(f.x + dx), y: Math.round(f.y + dy) };
      }
      const childIds = new Set(
        selection
          .filter((s): s is Extract<SelectionItem, { kind: "child" }> => s.kind === "child" && s.frameId === f.id)
          .map((s) => s.childId),
      );
      if (childIds.size === 0) return f;
      return {
        ...f,
        children: f.children.map((c) =>
          childIds.has(c.id) ? { ...c, x: Math.round(c.x + dx), y: Math.round(c.y + dy) } : c,
        ),
      };
    }),
  };
}

export function cloneSelectedPayload(
  scene: DesignScene,
  selection: DesignSelection,
): { frames: DesignFrameNode[]; children: { frameId: string; node: DesignChildNode }[] } {
  const frames: DesignFrameNode[] = [];
  const children: { frameId: string; node: DesignChildNode }[] = [];
  for (const item of selection) {
    const frame = scene.frames.find((f) => f.id === item.frameId);
    if (!frame) continue;
    if (item.kind === "frame") {
      frames.push(structuredClone(frame));
    } else {
      const child = frame.children.find((c) => c.id === item.childId);
      if (child) children.push({ frameId: frame.id, node: structuredClone(child) });
    }
  }
  return { frames, children };
}

export function pastePayload(
  scene: DesignScene,
  payload: { frames: DesignFrameNode[]; children: { frameId: string; node: DesignChildNode }[] },
  offset = 24,
): { scene: DesignScene; selection: DesignSelection } {
  const newSel: DesignSelection = [];
  const nextFrames = [...scene.frames];

  for (const f of payload.frames) {
    const nf: DesignFrameNode = {
      ...f,
      id: nextId("frame"),
      name: `${f.name} copy`,
      x: f.x + offset,
      y: f.y + offset,
      children: f.children.map((c) => ({ ...c, id: nextId(c.type) })),
    };
    nextFrames.push(nf);
    newSel.push({ kind: "frame", frameId: nf.id });
  }

  const byFrame = new Map<string, DesignChildNode[]>();
  for (const entry of payload.children) {
    const list = byFrame.get(entry.frameId) ?? [];
    list.push({
      ...entry.node,
      id: nextId(entry.node.type),
      x: entry.node.x + offset,
      y: entry.node.y + offset,
    });
    byFrame.set(entry.frameId, list);
  }

  const updatedFrames = nextFrames.map((f) => {
    const extra = byFrame.get(f.id);
    if (!extra) return f;
    for (const c of extra) newSel.push({ kind: "child", frameId: f.id, childId: c.id });
    return { ...f, children: [...f.children, ...extra] };
  });

  return { scene: { frames: updatedFrames }, selection: newSel };
}

export function reorderSelectedItems(
  scene: DesignScene,
  selection: DesignSelection,
  dir: 1 | -1,
): DesignScene {
  if (selection.length !== 1) return scene;
  const item = selection[0];
  if (item.kind === "frame") {
    const idx = scene.frames.findIndex((f) => f.id === item.frameId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= scene.frames.length) return scene;
    const frames = [...scene.frames];
    [frames[idx], frames[target]] = [frames[target], frames[idx]];
    return { frames };
  }
  return {
    frames: scene.frames.map((f) => {
      if (f.id !== item.frameId) return f;
      const idx = f.children.findIndex((c) => c.id === item.childId);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= f.children.length) return f;
      const children = [...f.children];
      [children[idx], children[target]] = [children[target], children[idx]];
      return { ...f, children };
    }),
  };
}

export function loadDesignScene(projectDir: string | null): DesignScene {
  if (!projectDir || typeof localStorage === "undefined") return EMPTY_SCENE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_SCENE;
    const map = JSON.parse(raw) as Record<string, DesignScene>;
    if (map[projectDir]) return map[projectDir];
    const legacyConcepts = projectDir.replace(/([\\/])_canvas(?=$|[\\/])/, "$1_concepts");
    if (legacyConcepts !== projectDir && map[legacyConcepts]) return map[legacyConcepts];
    const legacyDesign = projectDir.replace(/([\\/])(?:_canvas|_concepts)(?=$|[\\/])/, "$1_design-concept");
    return legacyDesign !== projectDir ? (map[legacyDesign] ?? EMPTY_SCENE) : EMPTY_SCENE;
  } catch {
    return EMPTY_SCENE;
  }
}

export function saveDesignScene(projectDir: string | null, scene: DesignScene): void {
  if (!projectDir || typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, DesignScene>) : {};
    map[projectDir] = scene;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors.
  }
}

export function createSampleDesignFrame(index: number, x: number, y: number): DesignFrameNode {
  return {
    id: nextId("frame"),
    type: "frame",
    name: `Frame ${index}`,
    x,
    y,
    width: 440,
    height: 620,
    fill: "#ffffff",
    stroke: "#e4e4e7",
    radius: 16,
    children: [
      {
        id: nextId("rect"),
        type: "rect",
        name: "Hero Card",
        x: 24,
        y: 24,
        width: 392,
        height: 180,
        fill: "#f4f4f5",
        radius: 12,
      },
      {
        id: nextId("text"),
        type: "text",
        name: "Heading",
        x: 40,
        y: 52,
        width: 320,
        height: 36,
        text: "Design Frame",
        fontSize: 28,
        fontWeight: 700,
        fill: "#18181b",
      },
      {
        id: nextId("text"),
        type: "text",
        name: "Subtitle",
        x: 40,
        y: 96,
        width: 340,
        height: 24,
        text: "Vektor 120fps — klik untuk pilih, geser, atau resize.",
        fontSize: 14,
        fontWeight: 400,
        fill: "#71717a",
      },
    ],
  };
}

export function hitTestScene(
  scene: DesignScene,
  wx: number,
  wy: number,
): SelectionItem | null {
  for (let fi = scene.frames.length - 1; fi >= 0; fi--) {
    const frame = scene.frames[fi];
    const inFrame =
      wx >= frame.x &&
      wx <= frame.x + frame.width &&
      wy >= frame.y &&
      wy <= frame.y + frame.height;
    if (!inFrame) continue;

    for (let ci = frame.children.length - 1; ci >= 0; ci--) {
      const child = frame.children[ci];
      const cx = frame.x + child.x;
      const cy = frame.y + child.y;
      if (wx >= cx && wx <= cx + child.width && wy >= cy && wy <= cy + child.height) {
        return { kind: "child", frameId: frame.id, childId: child.id };
      }
    }
    return { kind: "frame", frameId: frame.id };
  }
  return null;
}

export type ResizeCorner = "nw" | "ne" | "sw" | "se";

export function hitTestResizeHandle(
  rect: { x: number; y: number; width: number; height: number },
  wx: number,
  wy: number,
  scale: number,
): ResizeCorner | null {
  const r = 8 / Math.max(0.1, scale);
  const corners: [ResizeCorner, number, number][] = [
    ["nw", rect.x, rect.y],
    ["ne", rect.x + rect.width, rect.y],
    ["sw", rect.x, rect.y + rect.height],
    ["se", rect.x + rect.width, rect.y + rect.height],
  ];
  for (const [corner, hx, hy] of corners) {
    if (Math.abs(wx - hx) <= r && Math.abs(wy - hy) <= r) return corner;
  }
  return null;
}
