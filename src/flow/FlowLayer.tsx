import type { PageCamera } from "../preview/pageEngine";
import { FRAME_BAR, FRAME_PAD } from "../preview/frames";
import type { FlowEdge, FlowPage } from "./graph";
import { useCameraLayer, type View } from "./useCameraLayer";

interface FlowLayerProps {
  /** `back` is behind the pages (the faint arrows: they go under a page they cross); `front` is above them (the selected page's or design's, clear). */
  part: "back" | "front";
  edges: FlowEdge[];
  pages: FlowPage[];
  camera: PageCamera;
  /** The page or the section the user has selected: its arrows are drawn clearly, every other is faint. */
  selectedKey: string | null;
  selectedSectionId: string | null;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ACCENT = "#3550e0";

/** The window around a page, as drawn (its frame), in canvas pixels. */
const outer = (page: FlowPage): Box => ({
  x: page.x - FRAME_PAD,
  y: page.y - FRAME_BAR - FRAME_PAD,
  width: page.width + FRAME_PAD * 2,
  height: page.height + FRAME_BAR + FRAME_PAD * 2,
});

/**
 * The curve of one arrow, as four points of a Bézier in canvas pixels: out of the side of the source window at the height of
 * the link, into the side of the destination window just below its bar, like the connectors of a Figma prototype.
 */
function curve(edge: FlowEdge, from: Box, to: Box): { p: [number, number][]; start: [number, number] } {
  const sy = Math.min(Math.max(edge.spot.y + edge.spot.height / 2, from.y + FRAME_BAR), from.y + from.height - 12);
  const ey = to.y + FRAME_BAR + 60;
  if (to.x >= from.x + from.width - 1) {
    const d = Math.max(60, (to.x - (from.x + from.width)) * 0.5);
    const x0 = from.x + from.width;
    return { start: [x0, sy], p: [[x0, sy], [x0 + d, sy], [to.x - d, ey], [to.x, ey]] };
  }
  if (to.x + to.width <= from.x + 1) {
    const d = Math.max(60, (from.x - (to.x + to.width)) * 0.5);
    return { start: [from.x, sy], p: [[from.x, sy], [from.x - d, sy], [to.x + to.width + d, ey], [to.x + to.width, ey]] };
  }
  // Above or below it, in the same column: round the right side.
  const x0 = from.x + from.width;
  const x1 = to.x + to.width;
  const d = 120;
  return { start: [x0, sy], p: [[x0, sy], [Math.max(x0, x1) + d, sy], [Math.max(x0, x1) + d, ey], [x1, ey]] };
}

/**
 * The prototype drawn on the canvas: an arrow from each link or button to the page it opens. All of them are drawn, faint and
 * behind the pages; the ones of the selected page or section are clear and above them, and a page's navigation bar (which every page repeats) only for the
 * selected page, so the canvas stays readable. It follows the camera like the other layers.
 */
export function FlowLayer({ part, edges, pages, camera, selectedKey, selectedSectionId }: FlowLayerProps) {
  const svg = useCameraLayer<SVGSVGElement>(
    camera,
    (view: View, room) => {
      const layer = svg.current;
      if (!layer) return;
      const z = view.scale;
      const world = document.querySelector(".canvas-world");
      const deltaByKey = new Map<string, { dx: number; dy: number }>();
      const byKey = new Map(
        pages.map((page) => {
          const frame = world?.querySelector<HTMLElement>(`.design-page[data-key="${CSS.escape(page.key)}"]`);
          const liveX = frame ? parseFloat(frame.style.getPropertyValue("--fx")) : NaN;
          const liveY = frame ? parseFloat(frame.style.getPropertyValue("--fy")) : NaN;
          const dx = Number.isFinite(liveX) ? liveX - page.x : 0;
          const dy = Number.isFinite(liveY) ? liveY - page.y : 0;
          if (dx !== 0 || dy !== 0) deltaByKey.set(page.key, { dx, dy });
          return [page.key, outer({ ...page, x: page.x + dx, y: page.y + dy })];
        }),
      );
      const sx = (x: number) => view.x + x * z;
      const sy = (y: number) => view.y + y * z;
      const width = layer.clientWidth;
      const height = layer.clientHeight;
      const parts: string[] = [
        `<defs>
        <marker id="fl-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1l8 4-8 4z" fill="${ACCENT}"/></marker>
        <marker id="fl-head-faint" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M1 1l8 4-8 4z" fill="${ACCENT}" fill-opacity="0.35"/></marker>
      </defs>`,
      ];
      const strong: string[] = [];
      for (const edge of edges) {
        const emphasised = edge.from === selectedKey || edge.to === selectedKey || (selectedSectionId !== null && edge.sectionId === selectedSectionId);
        // A navigation bar is on every page: only the selected page's own is drawn.
        if (edge.nav && edge.from !== selectedKey) continue;
        // Each layer draws its own kind: the clear ones above the pages, the faint ones below them.
        if (emphasised !== (part === "front")) continue;
        const from = byKey.get(edge.from);
        const to = byKey.get(edge.to);
        if (!from || !to) continue;
        const fromDelta = deltaByKey.get(edge.from);
        const shiftedEdge = fromDelta
          ? { ...edge, spot: { ...edge.spot, x: edge.spot.x + fromDelta.dx, y: edge.spot.y + fromDelta.dy } }
          : edge;
        const { p, start } = curve(shiftedEdge, from, to);
        const xs = p.map((point) => sx(point[0]));
        const ys = p.map((point) => sy(point[1]));
        if (Math.max(...xs) < -room.x || Math.min(...xs) > width + room.x || Math.max(...ys) < -room.y || Math.min(...ys) > height + room.y) continue;
        const d = `M${xs[0]} ${ys[0]}C${xs[1]} ${ys[1]} ${xs[2]} ${ys[2]} ${xs[3]} ${ys[3]}`;
        const dot = `<circle cx="${sx(start[0])}" cy="${sy(start[1])}" r="${emphasised ? 4.5 : 3}" fill="${ACCENT}" fill-opacity="${emphasised ? 1 : 0.35}"/>`;
        if (emphasised) {
          const box = `<rect x="${sx(shiftedEdge.spot.x) - 3}" y="${sy(shiftedEdge.spot.y) - 3}" width="${shiftedEdge.spot.width * z + 6}" height="${shiftedEdge.spot.height * z + 6}" rx="${Math.min(10, 6 + z * 4)}" fill="${ACCENT}" fill-opacity="0.06" stroke="${ACCENT}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
          strong.push(`${box}<path d="${d}" fill="none" stroke="${ACCENT}" stroke-width="2" stroke-linecap="round" marker-end="url(#fl-head)"/>${dot}`);
        } else {
          parts.push(`<path d="${d}" fill="none" stroke="${ACCENT}" stroke-opacity="0.3" stroke-width="1.5" stroke-linecap="round" marker-end="url(#fl-head-faint)"/>${dot}`);
        }
      }
      // The clear ones last, so they are on top.
      layer.innerHTML = parts.join("") + strong.join("");
    },
    true,
  );
  return <svg ref={svg} className="fl-layer" aria-hidden="true" />;
}
