/**
 * The prototype, read from the pages themselves: which link or button on which page leads to which other page. There is no
 * separate prototype to build or keep in step; once a page is written its arrows exist. The same graph is checked (a link to
 * nowhere, a page nothing leads to) and told to the agent, which is how it keeps a flow coherent across turns.
 */

import type { Hotspot } from "../preview/pageHeights";
import type { LayoutIssue } from "./layoutCheck";
import { FIXED_KINDS } from "./meta";
import { isVariant, parentFile, stateOfFile } from "./variants";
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
  /** What does not fit its frame, once measured. */
  layout?: LayoutIssue[];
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

/**
 * Finds what a link or button leads to: the page it names (by its whole path first, then by its file name alone) and, when it asks for a
 * state (`orders.html#empty`, or data-set-state on this page), that state's picture. A state the page does not draw falls back to the
 * page itself, and says so, so the check can tell the agent about it.
 */
export function spotResolver<T extends { key: string; file: string }>(pages: T[]) {
  const whole = new Map(pages.map((page) => [page.file, page]));
  const byName = new Map<string, T>();
  for (const page of pages) if (!isVariant(page.file) && !byName.has(baseOf(page.file))) byName.set(baseOf(page.file), page);
  return (spot: { file: string; state?: string }, ownFile: string): { target: T | undefined; missingState?: string } => {
    const file = spot.file === "" ? parentFile(ownFile) : spot.file;
    const page = whole.get(file) ?? byName.get(baseOf(file));
    if (!page) return { target: undefined };
    if (spot.state && spot.state.toLowerCase() !== "default") {
      const variant = whole.get(`${page.file}#${spot.state}`);
      return variant ? { target: variant } : { target: page, missingState: spot.state };
    }
    return { target: page };
  };
}

/** What a page's links count for: a state's picture only draws the links that change the state, the page's own links are drawn once, from the page. */
const spotsOf = (page: FlowPage) => (isVariant(page.file) ? page.spots.filter((spot) => spot.file === "" || spot.state !== undefined) : page.spots);

export function buildEdges(pages: FlowPage[], sections: Section[]): FlowEdge[] {
  const find = spotResolver(pages);
  const sectionOf = new Map<string, string>();
  for (const section of sections) for (const key of section.pages) sectionOf.set(key, section.id);
  const edges: FlowEdge[] = [];
  for (const page of pages) {
    spotsOf(page).forEach((spot, index) => {
      const { target } = find(spot, page.file);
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
  const find = spotResolver(pages);
  const byKey = new Map(pages.map((page) => [page.key, page]));
  const issues: FlowIssue[] = [];
  const inbound = new Set<string>();
  const outbound = new Set<string>();
  for (const page of pages) {
    const section = () => sections.find((item) => item.pages.includes(page.key));
    for (const spot of spotsOf(page)) {
      const { target, missingState } = find(spot, page.file);
      if (!target) {
        issues.push({ kind: "broken", sectionId: section()?.id ?? "", file: page.file, detail: `${spot.label ? `"${spot.label}" ` : ""}links to ${spot.file}, which does not exist` });
      } else {
        if (missingState) {
          issues.push({ kind: "broken", sectionId: section()?.id ?? "", file: page.file, detail: `${spot.label ? `"${spot.label}" ` : ""}opens the state "${missingState}" of ${target.file}, which does not list it in kanvas:states` });
        }
        if (target.key === page.key) continue;
        inbound.add(target.key);
        // Changing the state of its own page does not lead anywhere else.
        if (!isVariant(target.file) || parentFile(target.file) !== parentFile(page.file)) outbound.add(page.key);
      }
    }
  }
  for (const section of sections) {
    // Slides, documents, posts and banners are not walked by links: their order is the flow.
    if (FIXED_KINDS.includes(section.kind) || section.pages.length < 2) continue;
    const real = section.pages.filter((key) => !isVariant(byKey.get(key)?.file));
    // A design with one page has no other page to lead to or from.
    if (real.length >= 2) {
      real.forEach((key, index) => {
      const page = byKey.get(key);
      if (!page) return;
      if (index > 0 && !inbound.has(key)) issues.push({ kind: "orphan", sectionId: section.id, file: page.file, detail: "no page links to it" });
      if (!outbound.has(key)) issues.push({ kind: "dead-end", sectionId: section.id, file: page.file, detail: "it links to no other page" });
      });
    }
    // A state that is drawn but that nothing in the prototype opens.
    for (const key of section.pages) {
      const page = byKey.get(key);
      if (page && isVariant(page.file) && !inbound.has(key)) {
        issues.push({ kind: "orphan", sectionId: section.id, file: parentFile(page.file), detail: `the state "${stateOfFile(page.file)}" is listed but nothing opens it: add a button with data-set-state="${stateOfFile(page.file)}" or a link to #${stateOfFile(page.file)}` });
      }
    }
  }
  return issues;
}

/**
 * The project as the agent needs to know it: every design on the canvas as a section, its pages in flow order, and where each
 * page leads. With this, "go back to the first app" is a lookup, not a guess.
 */
export function describeProject(pages: FlowPage[], sections: Section[], issues: FlowIssue[]): string {
  if (sections.length === 0) return "PROJECT MAP: no pages yet.";
  const find = spotResolver(pages);
  const byKey = new Map(pages.map((page) => [page.key, page]));
  const lines = ["PROJECT MAP (every design in this project, as sections on the Design canvas):"];
  sections.forEach((section, index) => {
    // The pictures of a page's states are not pages of their own: they show up as the states the page lists.
    const real = section.pages.filter((key) => !isVariant(byKey.get(key)?.file));
    lines.push(`${index + 1}. "${section.name}" [${section.kind}] ${section.implicit ? "(grouped by file name: it has no kanvas:section tag yet) " : ""}- ${real.length} page${real.length === 1 ? "" : "s"}, in flow order:`);
    real.forEach((key, position) => {
      const page = byKey.get(key);
      if (!page) return;
      const own: string[] = [];
      const nav = new Set<string>();
      for (const spot of page.spots) {
        const { target } = find(spot, page.file);
        if (!target || target.key === page.key) continue;
        if (spot.nav) nav.add(baseOf(target.file));
        else if (!own.some((entry) => entry.startsWith(baseOf(target.file)))) own.push(`${baseOf(target.file)}${spot.label ? ` ("${spot.label}")` : ""}`);
      }
      const leads = [own.length ? own.slice(0, 8).join(", ") : "", nav.size ? `nav bar: ${[...nav].slice(0, 8).join(", ")}` : ""].filter(Boolean).join("; ");
      const states = page.states && page.states.length ? ` [states: ${page.states.join(", ")}]` : "";
      lines.push(`   ${position + 1}. ${page.file} (${Math.round(page.width)}×${Math.round(page.height)})${states} → ${leads || "no links"}`);
    });
  });
  const misfits = pages.filter((page) => page.layout?.length && !isVariant(page.file));
  if (misfits.length) {
    lines.push("LAYOUT ISSUES to fix (measured on the rendered page; see HOW TO FIX LAYOUT ISSUES):");
    for (const page of misfits.slice(0, 20)) for (const issue of page.layout!.slice(0, 4)) lines.push(`- ${page.file}: ${issue.detail}`);
  }
  if (issues.length) {
    lines.push("FLOW ISSUES to fix:");
    for (const issue of issues.slice(0, 30)) lines.push(`- ${issue.file}: ${issue.detail}`);
  } else {
    lines.push("FLOW CHECK: no broken links, every page is reachable.");
  }
  return lines.join("\n");
}

