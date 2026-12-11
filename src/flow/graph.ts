/**
 * The prototype, read from the pages themselves: which link or button on which page leads to which other page. There is no
 * separate prototype to build or keep in step; once a page is written its arrows exist. The same graph is checked (a link to
 * nowhere, a page nothing leads to) and told to the agent, which is how it keeps a flow coherent across turns.
 */

import type { Hotspot } from "../preview/pageHeights";
import { FIXED_KINDS } from "./meta";
import type { Section } from "./sections";

export interface FlowPage {
  key: string;
  file: string;
  /** Where the page is on the canvas, and its size. */
  x: number;
  y: number;
  width: number;
  height: number;
  spots: Hotspot[];
  /** The states the page says it defines (kanvas:states). */
  states?: string[];
}

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  sectionId: string;
  label: string;
  /** Part of the page's navigation bar: every page repeats it, so it is only drawn for the page that is selected. */
  nav: boolean;
  /** The link or button, in canvas pixels. */
  spot: { x: number; y: number; width: number; height: number };
}

export type IssueKind = "broken" | "orphan" | "dead-end";

export interface FlowIssue {
  kind: IssueKind;
  sectionId: string;
  file: string;
  detail: string;
}

const baseOf = (file: string) => file.split("/").pop() ?? file;

/** Finds the page a link names: by its whole path first, then by its file name alone. */
function resolver(pages: FlowPage[]) {
  const whole = new Map(pages.map((page) => [page.file, page]));
  const byName = new Map<string, FlowPage>();
  for (const page of pages) if (!byName.has(baseOf(page.file))) byName.set(baseOf(page.file), page);
  return (target: string) => whole.get(target) ?? byName.get(baseOf(target));
}

export function buildEdges(pages: FlowPage[], sections: Section[]): FlowEdge[] {
  const find = resolver(pages);
  const sectionOf = new Map<string, string>();
  for (const section of sections) for (const key of section.pages) sectionOf.set(key, section.id);
  const edges: FlowEdge[] = [];
  for (const page of pages) {
    page.spots.forEach((spot, index) => {
      const target = find(spot.file);
      if (!target || target.key === page.key) return;
      edges.push({
        id: `${page.key}>${target.key}#${index}`,
        from: page.key,
        to: target.key,
        sectionId: sectionOf.get(page.key) ?? "",
        label: spot.label,
        nav: spot.nav,
        spot: { x: page.x + spot.x, y: page.y + spot.y, width: spot.width, height: spot.height },
      });
    });
  }
  return edges;
}

/** What is wrong with the flow: links to pages that do not exist, pages nothing leads to, pages that lead nowhere. */
export function checkFlow(pages: FlowPage[], sections: Section[]): FlowIssue[] {
  const find = resolver(pages);
  const byKey = new Map(pages.map((page) => [page.key, page]));
  const issues: FlowIssue[] = [];
  const inbound = new Set<string>();
  const outbound = new Set<string>();
  for (const page of pages) {
    for (const spot of page.spots) {
      const target = find(spot.file);
      if (!target) {
        const section = sections.find((item) => item.pages.includes(page.key));
        issues.push({ kind: "broken", sectionId: section?.id ?? "", file: page.file, detail: `${spot.label ? `"${spot.label}" ` : ""}links to ${spot.file}, which does not exist` });
      } else if (target.key !== page.key) {
        inbound.add(target.key);
        outbound.add(page.key);
      }
    }
  }
  for (const section of sections) {
    // Slides, documents, posts and banners are not walked by links: their order is the flow.
    if (FIXED_KINDS.includes(section.kind) || section.pages.length < 2) continue;
    section.pages.forEach((key, index) => {
      const page = byKey.get(key);
      if (!page) return;
      if (index > 0 && !inbound.has(key)) issues.push({ kind: "orphan", sectionId: section.id, file: page.file, detail: "no page links to it" });
      if (!outbound.has(key)) issues.push({ kind: "dead-end", sectionId: section.id, file: page.file, detail: "it links to no other page" });
    });
  }
  return issues;
}

/**
 * The project as the agent needs to know it: every design on the canvas as a section, its pages in flow order, and where each
 * page leads. With this, "go back to the first app" is a lookup, not a guess.
 */
export function describeProject(pages: FlowPage[], sections: Section[], issues: FlowIssue[]): string {
  if (sections.length === 0) return "PROJECT MAP: no pages yet.";
  const find = resolver(pages);
  const byKey = new Map(pages.map((page) => [page.key, page]));
  const lines = ["PROJECT MAP (every design in this project, as sections on the Design canvas):"];
  sections.forEach((section, index) => {
    lines.push(`${index + 1}. "${section.name}" [${section.kind}] ${section.implicit ? "(grouped by file name: it has no kanvas:section tag yet) " : ""}- ${section.pages.length} page${section.pages.length === 1 ? "" : "s"}, in flow order:`);
    section.pages.forEach((key, position) => {
      const page = byKey.get(key);
      if (!page) return;
      const own: string[] = [];
      const nav = new Set<string>();
      for (const spot of page.spots) {
        const target = find(spot.file);
        if (!target || target.key === page.key) continue;
        if (spot.nav) nav.add(baseOf(target.file));
        else if (!own.some((entry) => entry.startsWith(baseOf(target.file)))) own.push(`${baseOf(target.file)}${spot.label ? ` ("${spot.label}")` : ""}`);
      }
      const leads = [own.length ? own.slice(0, 8).join(", ") : "", nav.size ? `nav bar: ${[...nav].slice(0, 8).join(", ")}` : ""].filter(Boolean).join("; ");
      const states = page.states && page.states.length ? ` [states: ${page.states.join(", ")}]` : "";
      lines.push(`   ${position + 1}. ${page.file} (${Math.round(page.width)}×${Math.round(page.height)})${states} → ${leads || "no links"}`);
    });
  });
  if (issues.length) {
    lines.push("FLOW ISSUES to fix:");
    for (const issue of issues.slice(0, 30)) lines.push(`- ${issue.file}: ${issue.detail}`);
  } else {
    lines.push("FLOW CHECK: no broken links, every page is reachable.");
  }
  return lines.join("\n");
}

