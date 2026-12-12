import { useCallback, useEffect, useRef, useState } from "react";
import { canFollow, followTransform, margins, SETTLE_MS } from "../preview/overscan";
import {
  createSampleDesignFrame,
  getItemRect,
  hasSelItem,
  hitTestResizeHandle,
  hitTestScene,
  nextId,
  sameSelItem,
  toggleSelItem,
  type DesignChildNode,
  type DesignFrameNode,
  type DesignScene,
  type DesignSelection,
  type DesignTool,
  type ResizeCorner,
  type SelectionItem,
} from "./scene";

export interface CameraView {
  x: number;
  y: number;
  scale: number;
}

interface DesignCanvasLayerProps {
  scene: DesignScene;
  tool: DesignTool;
  selection: DesignSelection;
  spacePanning?: boolean;
  cameraRef: React.MutableRefObject<CameraView>;
  subscribeCamera: (listener: (view: CameraView) => void) => () => void;
  onBeforeMutate?: () => void;
  onChangeScene: (updater: (prev: DesignScene) => DesignScene) => void;
  onSelect: (target: DesignSelection) => void;
  onToolChange: (tool: DesignTool) => void;
  /** A press on empty canvas with the select tool (not on a frame or an element): whatever else is selected, a page or a design, is let go. */
  onEmptyPress?: (wx: number, wy: number) => void;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

/** Wrapped lines per text, font and width: measuring every word on every frame made panning stutter. */
const wrapCache = new Map<string, string[]>();

function wrapLines(ctx: CanvasRenderingContext2D, text: string, limit: number): string[] {
  const key = `${ctx.font}|${limit}|${text}`;
  const hit = wrapCache.get(key);
  if (hit) return hit;
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${line} ${words[i]}`;
      if (ctx.measureText(candidate).width <= limit) {
        line = candidate;
      } else {
        lines.push(line);
        line = words[i];
      }
    }
    lines.push(line);
  }
  if (wrapCache.size > 400) wrapCache.clear();
  wrapCache.set(key, lines);
  return lines;
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
) {
  const limit = Math.max(20, maxWidth);
  let cursorY = y;
  for (const line of wrapLines(ctx, text, limit)) {
    if (line !== "") ctx.fillText(line, x, cursorY);
    cursorY += lineHeight;
  }
}

export function DesignCanvasLayer({
  scene,
  tool,
  selection,
  spacePanning = false,
  cameraRef,
  subscribeCamera,
  onBeforeMutate,
  onChangeScene,
  onSelect,
  onToolChange,
  onEmptyPress,
}: DesignCanvasLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // The layer is bigger than the screen and only moves while the camera pans (see preview/overscan.ts).
  const margin = useRef({ mx: 0, my: 0 });
  const drawnFor = useRef<CameraView | null>(null);
  const settleTimer = useRef(0);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  const [draftRect, setDraftRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
    kind: "draw" | "marquee";
  } | null>(null);
  const draftRectRef = useRef(draftRect);
  draftRectRef.current = draftRect;

  type SnapGuide = { axis: "x" | "y"; pos: number; from: number; to: number };
  const snapGuidesRef = useRef<SnapGuide[]>([]);

  const [editingText, setEditingText] = useState<{
    frameId: string;
    childId?: string;
    value: string;
    screenX: number;
    screenY: number;
    screenW: number;
    fontSize: number;
  } | null>(null);

  const dragState = useRef<
    | {
        mode: "move";
        startWX: number;
        startWY: number;
        origins: { item: SelectionItem; x: number; y: number }[];
        snapshotTaken: boolean;
      }
    | {
        mode: "resize";
        target: SelectionItem;
        corner: ResizeCorner;
        startWX: number;
        startWY: number;
        orig: { x: number; y: number; width: number; height: number };
        snapshotTaken: boolean;
      }
    | {
        mode: "draw";
        kind: "frame" | "rect";
        frameId: string | null;
        startWX: number;
        startWY: number;
      }
    | {
        mode: "marquee";
        startWX: number;
        startWY: number;
        baseSelection: DesignSelection;
      }
    | null
  >(null);

  const render = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const cam = cameraRef.current;
    drawnFor.current = { x: cam.x, y: cam.y, scale: cam.scale };
    canvas.style.transform = "";
    // In the canvas's own coordinates: its corner is the outer edge of the margin.
    const view = { x: cam.x + margin.current.mx, y: cam.y + margin.current.my, scale: cam.scale };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    ctx.setTransform(
      dpr * view.scale,
      0,
      0,
      dpr * view.scale,
      dpr * view.x,
      dpr * view.y,
    );

    const currentScene = sceneRef.current;
    // Only what is on screen gets drawn: the scene is redrawn on every frame of a pan.
    const left = -view.x / view.scale;
    const top = -view.y / view.scale;
    const right = (width - view.x) / view.scale;
    const bottom = (height - view.y) / view.scale;
    for (const frame of currentScene.frames) {
      const labelRoom = 28 / view.scale;
      if (
        frame.x > right ||
        frame.x + frame.width < left ||
        frame.y - labelRoom > bottom ||
        frame.y + frame.height < top
      ) {
        continue;
      }
      const labelFont = Math.max(10, 12 / view.scale);
      const screenW = frame.width * view.scale;
      const labelText =
        screenW >= 140
          ? `${frame.name} · ${Math.round(frame.width)}×${Math.round(frame.height)}`
          : frame.name;
      ctx.save();
      ctx.beginPath();
      ctx.rect(frame.x, frame.y - 28 / view.scale, frame.width, 28 / view.scale);
      ctx.clip();
      ctx.font = `500 ${labelFont}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillStyle = "#71717a";
      ctx.textBaseline = "bottom";
      ctx.fillText(labelText, frame.x, frame.y - 6 / view.scale);
      ctx.restore();

      drawRoundedRect(ctx, frame.x, frame.y, frame.width, frame.height, frame.radius);
      ctx.fillStyle = frame.fill;
      ctx.fill();
      ctx.lineWidth = 1 / view.scale;
      ctx.strokeStyle = frame.stroke ?? "#e4e4e7";
      ctx.stroke();

      ctx.save();
      drawRoundedRect(ctx, frame.x, frame.y, frame.width, frame.height, frame.radius);
      ctx.clip();

      for (const child of frame.children) {
        const cx = frame.x + child.x;
        const cy = frame.y + child.y;
        if (cx > right || cx + child.width < left || cy > bottom || cy + child.height < top) continue;
        if (child.type === "rect") {
          drawRoundedRect(ctx, cx, cy, child.width, child.height, child.radius);
          ctx.fillStyle = child.fill;
          ctx.fill();
          if (child.stroke) {
            ctx.lineWidth = 1 / view.scale;
            ctx.strokeStyle = child.stroke;
            ctx.stroke();
          }
        } else if (child.type === "text") {
          // Text too small to read is not worth measuring and drawing.
          if (child.fontSize * view.scale < 2.5) continue;
          ctx.font = `${child.fontWeight} ${child.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
          ctx.fillStyle = child.fill;
          ctx.textBaseline = "top";
          drawWrappedText(ctx, child.text, cx, cy, child.width, child.fontSize * 1.28);
        }
      }
      ctx.restore();
    }

    const draft = draftRectRef.current;
    if (draft) {
      ctx.save();
      ctx.fillStyle = "rgba(59, 130, 246, 0.08)";
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1.5 / view.scale;
      ctx.fillRect(draft.x, draft.y, draft.width, draft.height);
      ctx.strokeRect(draft.x, draft.y, draft.width, draft.height);
      ctx.restore();
    }

    if (snapGuidesRef.current.length > 0) {
      ctx.save();
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 1.25 / view.scale;
      for (const g of snapGuidesRef.current) {
        ctx.beginPath();
        if (g.axis === "x") {
          ctx.moveTo(g.pos, g.from);
          ctx.lineTo(g.pos, g.to);
        } else {
          ctx.moveTo(g.from, g.pos);
          ctx.lineTo(g.to, g.pos);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    const currentSel = selectionRef.current;
    if (currentSel.length > 0) {
      ctx.save();
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1.5 / view.scale;
      for (const item of currentSel) {
        const selBox = getItemRect(currentScene, item);
        if (!selBox) continue;
        ctx.strokeRect(selBox.x, selBox.y, selBox.width, selBox.height);

        if (currentSel.length === 1) {
          const handleSize = 7 / view.scale;
          const half = handleSize / 2;
          const corners = [
            [selBox.x, selBox.y],
            [selBox.x + selBox.width, selBox.y],
            [selBox.x, selBox.y + selBox.height],
            [selBox.x + selBox.width, selBox.y + selBox.height],
          ];
          ctx.fillStyle = "#ffffff";
          for (const [hx, hy] of corners) {
            ctx.fillRect(hx - half, hy - half, handleSize, handleSize);
            ctx.strokeRect(hx - half, hy - half, handleSize, handleSize);
          }
        }
      }
      ctx.restore();
    }
  }, [cameraRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;
    Object.assign(canvas.style, { right: "auto", bottom: "auto", willChange: "transform" });
    const layout = () => {
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      if (w === 0 || h === 0) return;
      margin.current = margins(w, h);
      const { mx, my } = margin.current;
      canvas.style.left = `${-mx}px`;
      canvas.style.top = `${-my}px`;
      canvas.style.width = `${w + mx * 2}px`;
      canvas.style.height = `${h + my * 2}px`;
      canvas.style.transformOrigin = `${mx}px ${my}px`;
      render();
    };
    layout();
    const unsub = subscribeCamera((view) => {
      if (!canFollow(view, drawnFor.current, margin.current.mx, margin.current.my, true)) {
        render();
        return;
      }
      // A pan or a zoom: the picture stays and the compositor moves and scales it; it is drawn again once the camera is still.
      canvas.style.transform = followTransform(view, drawnFor.current);
      window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(render, SETTLE_MS);
    });
    const ro = new ResizeObserver(layout);
    ro.observe(parent);
    return () => {
      unsub();
      ro.disconnect();
      window.clearTimeout(settleTimer.current);
    };
  }, [render, subscribeCamera]);

  useEffect(() => {
    render();
  }, [scene, selection, draftRect, render]);

  const toWorld = (clientX: number, clientY: number) => {
    // From the parent: the canvas itself is bigger than the screen and moves while the camera pans.
    const rect = canvasRef.current?.parentElement?.getBoundingClientRect();
    const sx = clientX - (rect?.left ?? 0);
    const sy = clientY - (rect?.top ?? 0);
    const view = cameraRef.current;
    return {
      wx: (sx - view.x) / view.scale,
      wy: (sy - view.y) / view.scale,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || spacePanning) return;
    const { wx, wy } = toWorld(e.clientX, e.clientY);

    if (tool === "frame" || tool === "rect") {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      const hitFrame =
        tool === "rect"
          ? [...scene.frames]
              .reverse()
              .find((f) => wx >= f.x && wx <= f.x + f.width && wy >= f.y && wy <= f.y + f.height)
          : null;
      dragState.current = {
        mode: "draw",
        kind: tool,
        frameId: hitFrame?.id ?? null,
        startWX: wx,
        startWY: wy,
      };
      setDraftRect({ x: wx, y: wy, width: 0, height: 0, kind: "draw" });
      return;
    }

    if (tool === "text") {
      e.stopPropagation();
      const hitFrame = [...scene.frames]
        .reverse()
        .find((f) => wx >= f.x && wx <= f.x + f.width && wy >= f.y && wy <= f.y + f.height);
      if (!hitFrame) return;
      onBeforeMutate?.();
      const child: DesignChildNode = {
        id: nextId("text"),
        type: "text",
        name: "Teks",
        x: Math.round(wx - hitFrame.x),
        y: Math.round(wy - hitFrame.y),
        width: 240,
        height: 28,
        text: "Tulis teks...",
        fontSize: 18,
        fontWeight: 600,
        fill: "#18181b",
      };
      onChangeScene((prev) => ({
        frames: prev.frames.map((f) =>
          f.id === hitFrame.id ? { ...f, children: [...f.children, child] } : f,
        ),
      }));
      onSelect([{ kind: "child", frameId: hitFrame.id, childId: child.id }]);
      onToolChange("select");
      return;
    }

    if (selection.length === 1) {
      const selBox = getItemRect(scene, selection[0]);
      if (selBox) {
        const corner = hitTestResizeHandle(selBox, wx, wy, cameraRef.current.scale);
        if (corner) {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragState.current = {
            mode: "resize",
            target: selection[0],
            corner,
            startWX: wx,
            startWY: wy,
            orig: selBox,
            snapshotTaken: false,
          };
          return;
        }
      }
    }

    const hitLabel = (() => {
      const view = cameraRef.current;
      const ctx = canvasRef.current?.getContext("2d");
      const labelFont = Math.max(10, 12 / view.scale);
      if (ctx) {
        ctx.font = `500 ${labelFont}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      }
      for (let i = scene.frames.length - 1; i >= 0; i--) {
        const frame = scene.frames[i];
        const text = `${frame.name} · ${Math.round(frame.width)}×${Math.round(frame.height)}`;
        const textW = ctx ? ctx.measureText(text).width : (text.length * 7) / view.scale;
        const top = frame.y - 24 / view.scale;
        const bottom = frame.y - 2 / view.scale;
        if (wx >= frame.x && wx <= frame.x + textW + 8 / view.scale && wy >= top && wy <= bottom) {
          return frame;
        }
      }
      return null;
    })();

    if (hitLabel) {
      e.stopPropagation();
      const view = cameraRef.current;
      onSelect([{ kind: "frame", frameId: hitLabel.id }]);
      setEditingText({
        frameId: hitLabel.id,
        value: hitLabel.name,
        screenX: hitLabel.x * view.scale + view.x,
        screenY: hitLabel.y * view.scale + view.y - 24,
        screenW: Math.max(160, Math.min(320, hitLabel.width * view.scale)),
        fontSize: 12,
      });
      return;
    }

    const hit = hitTestScene(scene, wx, wy);
    if (!hit) {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragState.current = {
        mode: "marquee",
        startWX: wx,
        startWY: wy,
        baseSelection: e.shiftKey ? selection : [],
      };
      setDraftRect({ x: wx, y: wy, width: 0, height: 0, kind: "marquee" });
      if (!e.shiftKey && selection.length > 0) onSelect([]);
      if (!e.shiftKey) onEmptyPress?.(wx, wy);
      return;
    }

    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);

    const nextSelection = e.shiftKey
      ? toggleSelItem(selection, hit)
      : hasSelItem(selection, hit)
        ? selection
        : [hit];
    onSelect(nextSelection);

    const origins: { item: SelectionItem; x: number; y: number }[] = [];
    for (const sel of nextSelection) {
      const frame = scene.frames.find((f) => f.id === sel.frameId);
      if (!frame) continue;
      if (sel.kind === "frame") {
        origins.push({ item: sel, x: frame.x, y: frame.y });
      } else {
        const child = frame.children.find((c) => c.id === sel.childId);
        if (child) origins.push({ item: sel, x: child.x, y: child.y });
      }
    }

    if (origins.length > 0) {
      dragState.current = {
        mode: "move",
        startWX: wx,
        startWY: wy,
        origins,
        snapshotTaken: false,
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragState.current;
    if (!drag) return;
    e.stopPropagation();
    const { wx, wy } = toWorld(e.clientX, e.clientY);

    if (drag.mode === "draw" || drag.mode === "marquee") {
      const x = Math.min(drag.startWX, wx);
      const y = Math.min(drag.startWY, wy);
      const width = Math.abs(wx - drag.startWX);
      const height = Math.abs(wy - drag.startWY);
      setDraftRect({ x, y, width, height, kind: drag.mode });
      return;
    }

    const dx = wx - drag.startWX;
    const dy = wy - drag.startWY;
    if (!drag.snapshotTaken && (Math.abs(dx) >= 1 || Math.abs(dy) >= 1)) {
      drag.snapshotTaken = true;
      onBeforeMutate?.();
    }

    if (drag.mode === "move") {
      let snapDX = dx;
      let snapDY = dy;
      const guides: SnapGuide[] = [];

      if (drag.origins.length === 1) {
        const only = drag.origins[0];
        const targetItem = only.item;
        const thresh = 6 / Math.max(0.1, cameraRef.current.scale);
        if (targetItem.kind === "child") {
          const parent = sceneRef.current.frames.find((f) => f.id === targetItem.frameId);
          const child = parent?.children.find((c) => c.id === targetItem.childId);
          if (parent && child) {
            const propX = only.x + dx;
            const propY = only.y + dy;
            const xAnchors = [0, child.width / 2, child.width];
            const yAnchors = [0, child.height / 2, child.height];
            const xTargets: { pos: number; from: number; to: number }[] = [
              { pos: 0, from: 0, to: parent.height },
              { pos: parent.width / 2, from: 0, to: parent.height },
              { pos: parent.width, from: 0, to: parent.height },
            ];
            const yTargets: { pos: number; from: number; to: number }[] = [
              { pos: 0, from: 0, to: parent.width },
              { pos: parent.height / 2, from: 0, to: parent.width },
              { pos: parent.height, from: 0, to: parent.width },
            ];
            for (const sib of parent.children) {
              if (sib.id === child.id) continue;
              const minY = Math.min(propY, sib.y);
              const maxY = Math.max(propY + child.height, sib.y + sib.height);
              xTargets.push(
                { pos: sib.x, from: minY, to: maxY },
                { pos: sib.x + sib.width / 2, from: minY, to: maxY },
                { pos: sib.x + sib.width, from: minY, to: maxY },
              );
              const minX = Math.min(propX, sib.x);
              const maxX = Math.max(propX + child.width, sib.x + sib.width);
              yTargets.push(
                { pos: sib.y, from: minX, to: maxX },
                { pos: sib.y + sib.height / 2, from: minX, to: maxX },
                { pos: sib.y + sib.height, from: minX, to: maxX },
              );
            }
            let bestX: { diff: number; delta: number; guide: SnapGuide } | null = null;
            for (const a of xAnchors) {
              for (const t of xTargets) {
                const d = Math.abs(propX + a - t.pos);
                if (d <= thresh && (!bestX || d < bestX.diff)) {
                  bestX = {
                    diff: d,
                    delta: t.pos - a - only.x,
                    guide: {
                      axis: "x",
                      pos: parent.x + t.pos,
                      from: parent.y + t.from,
                      to: parent.y + t.to,
                    },
                  };
                }
              }
            }
            let bestY: { diff: number; delta: number; guide: SnapGuide } | null = null;
            for (const a of yAnchors) {
              for (const t of yTargets) {
                const d = Math.abs(propY + a - t.pos);
                if (d <= thresh && (!bestY || d < bestY.diff)) {
                  bestY = {
                    diff: d,
                    delta: t.pos - a - only.y,
                    guide: {
                      axis: "y",
                      pos: parent.y + t.pos,
                      from: parent.x + t.from,
                      to: parent.x + t.to,
                    },
                  };
                }
              }
            }
            if (bestX) {
              snapDX = bestX.delta;
              guides.push(bestX.guide);
            }
            if (bestY) {
              snapDY = bestY.delta;
              guides.push(bestY.guide);
            }
          }
        } else if (only.item.kind === "frame") {
          const frame = sceneRef.current.frames.find((f) => f.id === only.item.frameId);
          if (frame) {
            const propX = only.x + dx;
            const propY = only.y + dy;
            let bestX: { diff: number; delta: number; guide: SnapGuide } | null = null;
            let bestY: { diff: number; delta: number; guide: SnapGuide } | null = null;
            for (const sib of sceneRef.current.frames) {
              if (sib.id === frame.id) continue;
              const minY = Math.min(propY, sib.y) - 24;
              const maxY = Math.max(propY + frame.height, sib.y + sib.height) + 24;
              for (const a of [0, frame.width / 2, frame.width]) {
                for (const t of [sib.x, sib.x + sib.width / 2, sib.x + sib.width]) {
                  const d = Math.abs(propX + a - t);
                  if (d <= thresh && (!bestX || d < bestX.diff)) {
                    bestX = {
                      diff: d,
                      delta: t - a - only.x,
                      guide: { axis: "x", pos: t, from: minY, to: maxY },
                    };
                  }
                }
              }
              const minX = Math.min(propX, sib.x) - 24;
              const maxX = Math.max(propX + frame.width, sib.x + sib.width) + 24;
              for (const a of [0, frame.height / 2, frame.height]) {
                for (const t of [sib.y, sib.y + sib.height / 2, sib.y + sib.height]) {
                  const d = Math.abs(propY + a - t);
                  if (d <= thresh && (!bestY || d < bestY.diff)) {
                    bestY = {
                      diff: d,
                      delta: t - a - only.y,
                      guide: { axis: "y", pos: t, from: minX, to: maxX },
                    };
                  }
                }
              }
            }
            if (bestX) {
              snapDX = bestX.delta;
              guides.push(bestX.guide);
            }
            if (bestY) {
              snapDY = bestY.delta;
              guides.push(bestY.guide);
            }
          }
        }
      }

      snapGuidesRef.current = guides;
      onChangeScene((prev) => ({
        frames: prev.frames.map((f) => {
          const frameOrigin = drag.origins.find(
            (o) => o.item.kind === "frame" && o.item.frameId === f.id,
          );
          if (frameOrigin) {
            return {
              ...f,
              x: Math.round(frameOrigin.x + snapDX),
              y: Math.round(frameOrigin.y + snapDY),
            };
          }
          const childOrigins = drag.origins.filter(
            (o) => o.item.kind === "child" && o.item.frameId === f.id,
          );
          if (childOrigins.length === 0) return f;
          return {
            ...f,
            children: f.children.map((c) => {
              const found = childOrigins.find(
                (o) => o.item.kind === "child" && o.item.childId === c.id,
              );
              return found
                ? { ...c, x: Math.round(found.x + snapDX), y: Math.round(found.y + snapDY) }
                : c;
            }),
          };
        }),
      }));
    } else if (drag.mode === "resize") {
      const { orig, corner } = drag;
      let nextX = orig.x;
      let nextY = orig.y;
      let nextW = orig.width;
      let nextH = orig.height;
      if (corner.includes("e")) nextW = Math.max(24, orig.width + dx);
      if (corner.includes("s")) nextH = Math.max(24, orig.height + dy);
      if (corner.includes("w")) {
        nextW = Math.max(24, orig.width - dx);
        nextX = orig.x + (orig.width - nextW);
      }
      if (corner.includes("n")) {
        nextH = Math.max(24, orig.height - dy);
        nextY = orig.y + (orig.height - nextH);
      }

      onChangeScene((prev) => ({
        frames: prev.frames.map((f) => {
          if (f.id !== drag.target.frameId) return f;
          if (drag.target.kind === "frame") {
            return {
              ...f,
              x: Math.round(nextX),
              y: Math.round(nextY),
              width: Math.round(nextW),
              height: Math.round(nextH),
            };
          }
          const targetChildId = drag.target.childId;
          return {
            ...f,
            children: f.children.map((c) =>
              c.id === targetChildId
                ? {
                    ...c,
                    x: Math.round(nextX - f.x),
                    y: Math.round(nextY - f.y),
                    width: Math.round(nextW),
                    height: Math.round(nextH),
                  }
                : c,
            ),
          };
        }),
      }));
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragState.current;
    if (!drag) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (drag.mode === "marquee") {
      const rect = draftRectRef.current;
      setDraftRect(null);
      if (rect && (rect.width >= 4 || rect.height >= 4)) {
        const hits: DesignSelection = [...drag.baseSelection];
        const intersects = (r: { x: number; y: number; width: number; height: number }) =>
          r.x < rect.x + rect.width &&
          r.x + r.width > rect.x &&
          r.y < rect.y + rect.height &&
          r.y + r.height > rect.y;

        const deepSelect = e.metaKey || e.ctrlKey;
        const containsFrame = (f: { x: number; y: number; width: number; height: number }) =>
          f.x >= rect.x &&
          f.y >= rect.y &&
          f.x + f.width <= rect.x + rect.width &&
          f.y + f.height <= rect.y + rect.height;

        for (const f of scene.frames) {
          if (!deepSelect && containsFrame(f)) {
            const item: SelectionItem = { kind: "frame", frameId: f.id };
            if (!hits.some((h) => sameSelItem(h, item))) hits.push(item);
            continue;
          }
          for (const c of f.children) {
            if (intersects({ x: f.x + c.x, y: f.y + c.y, width: c.width, height: c.height })) {
              const item: SelectionItem = { kind: "child", frameId: f.id, childId: c.id };
              if (!hits.some((h) => sameSelItem(h, item))) hits.push(item);
            }
          }
          if (
            f.children.length === 0 &&
            intersects({ x: f.x, y: f.y, width: f.width, height: f.height })
          ) {
            const item: SelectionItem = { kind: "frame", frameId: f.id };
            if (!hits.some((h) => sameSelItem(h, item))) hits.push(item);
          }
        }
        onSelect(hits);
      }
      dragState.current = null;
      return;
    }

    if (drag.mode === "draw") {
      const rect = draftRectRef.current;
      setDraftRect(null);
      if (drag.kind === "frame") {
        onBeforeMutate?.();
        const isClick = !rect || (rect.width < 12 && rect.height < 12);
        const frame: DesignFrameNode = isClick
          ? createSampleDesignFrame(scene.frames.length + 1, Math.round(drag.startWX), Math.round(drag.startWY))
          : {
              id: nextId("frame"),
              type: "frame",
              name: `Frame ${scene.frames.length + 1}`,
              x: Math.round(rect.x),
              y: Math.round(rect.y),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
              fill: "#ffffff",
              stroke: "#e4e4e7",
              radius: 12,
              children: [],
            };
        onChangeScene((prev) => ({ frames: [...prev.frames, frame] }));
        onSelect([{ kind: "frame", frameId: frame.id }]);
        onToolChange("select");
      } else if (drag.kind === "rect" && drag.frameId && rect && rect.width >= 6 && rect.height >= 6) {
        const parent = scene.frames.find((f) => f.id === drag.frameId);
        if (parent) {
          onBeforeMutate?.();
          const child: DesignChildNode = {
            id: nextId("rect"),
            type: "rect",
            name: "Kotak",
            x: Math.round(rect.x - parent.x),
            y: Math.round(rect.y - parent.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            fill: "#e4e4e7",
            radius: 8,
          };
          onChangeScene((prev) => ({
            frames: prev.frames.map((f) =>
              f.id === parent.id ? { ...f, children: [...f.children, child] } : f,
            ),
          }));
          onSelect([{ kind: "child", frameId: parent.id, childId: child.id }]);
          onToolChange("select");
        }
      }
    }

    snapGuidesRef.current = [];
    dragState.current = null;
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { wx, wy } = toWorld(e.clientX, e.clientY);
    const hitLabel = (() => {
      const view = cameraRef.current;
      const ctx = canvasRef.current?.getContext("2d");
      const labelFont = Math.max(10, 12 / view.scale);
      if (ctx) {
        ctx.font = `500 ${labelFont}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      }
      for (let i = scene.frames.length - 1; i >= 0; i--) {
        const frame = scene.frames[i];
        const text = `${frame.name} · ${Math.round(frame.width)}×${Math.round(frame.height)}`;
        const textW = ctx ? ctx.measureText(text).width : (text.length * 7) / view.scale;
        const top = frame.y - 24 / view.scale;
        const bottom = frame.y - 2 / view.scale;
        if (wx >= frame.x && wx <= frame.x + textW + 8 / view.scale && wy >= top && wy <= bottom) {
          return frame;
        }
      }
      return null;
    })();

    if (hitLabel) {
      e.stopPropagation();
      const view = cameraRef.current;
      onSelect([{ kind: "frame", frameId: hitLabel.id }]);
      setEditingText({
        frameId: hitLabel.id,
        value: hitLabel.name,
        screenX: hitLabel.x * view.scale + view.x,
        screenY: hitLabel.y * view.scale + view.y - 24,
        screenW: Math.max(160, Math.min(320, hitLabel.width * view.scale)),
        fontSize: 12,
      });
      return;
    }

    const hit = hitTestScene(scene, wx, wy);
    if (!hit || hit.kind !== "child") return;
    const frame = scene.frames.find((f) => f.id === hit.frameId);
    const child = frame?.children.find((c) => c.id === hit.childId);
    if (!frame || !child || child.type !== "text") return;
    const view = cameraRef.current;
    setEditingText({
      frameId: frame.id,
      childId: child.id,
      value: child.text,
      screenX: (frame.x + child.x) * view.scale + view.x,
      screenY: (frame.y + child.y) * view.scale + view.y,
      screenW: Math.max(140, child.width * view.scale),
      fontSize: Math.max(12, child.fontSize * view.scale),
    });
  };

  const commitTextEdit = () => {
    if (!editingText) return;
    const { frameId, childId, value } = editingText;
    const trimmed = value.trim();
    onBeforeMutate?.();
    onChangeScene((prev) => ({
      frames: prev.frames.map((f) => {
        if (f.id !== frameId) return f;
        if (!childId) {
          return trimmed !== "" ? { ...f, name: trimmed } : f;
        }
        return {
          ...f,
          children: f.children.map((c) =>
            c.id === childId && c.type === "text" ? { ...c, text: value } : c,
          ),
        };
      }),
    }));
    setEditingText(null);
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        className={`design-canvas-layer tool-${spacePanning ? "pan" : tool}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onDoubleClick}
      />
      {editingText && (
        <input
          type="text"
          className="design-inline-text"
          autoFocus
          value={editingText.value}
          style={{
            left: editingText.screenX,
            top: editingText.screenY,
            width: editingText.screenW,
            fontSize: editingText.fontSize,
          }}
          onChange={(e) => setEditingText({ ...editingText, value: e.target.value })}
          onBlur={commitTextEdit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitTextEdit();
            if (e.key === "Escape") setEditingText(null);
          }}
        />
      )}
    </>
  );
}
