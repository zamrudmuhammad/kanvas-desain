/**
 * The agent's `page_check` tool (src-tauri/src/mcp.rs) is answered here: the pages are read from disk as they are now (the agent
 * has just written them), laid out at their real size in the same hidden frame that measures every page for the canvas, and
 * what does not fit is sent back as plain text.
 */

import { useEffect } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { projectPages, readProjectHtml } from "../agent";
import { pageMeasure } from "../preview/pageHeights";
import { fixedSizeOf, inferKind, parsePageMeta } from "./meta";
import { isVariant } from "./variants";

interface Request {
  id: number;
  dir: string;
  files: string[];
}

/** A file as the agent may name it (absolute, `./deck-3.html`) made relative to the project folder. */
function relative(file: string, dir: string): string {
  const root = dir.endsWith("/") ? dir : `${dir}/`;
  return (file.startsWith(root) ? file.slice(root.length) : file).replace(/^\.\//, "");
}

async function checkPage(dir: string, file: string): Promise<string> {
  const html = await readProjectHtml(dir, file).catch(() => null);
  if (html === null) return `- ${file}: not found in the project folder.`;
  const meta = parsePageMeta(html);
  const kind = inferKind(meta, file);
  const fixed = fixedSizeOf(meta, kind);
  const width = fixed?.width ?? meta.device?.width ?? (kind === "app" ? 440 : 1440);
  const { issues = [] } = await pageMeasure(html, width, fixed?.height);
  const size = fixed ? `${fixed.width}×${fixed.height} ${kind}` : `${width}px wide ${kind} screen`;
  if (!issues.length) return `- ${file} (${size}): fits, no issues.`;
  return [`- ${file} (${size}): ${issues.length} issue${issues.length === 1 ? "" : "s"}`, ...issues.map((issue) => `    • ${issue.detail}`)].join("\n");
}

async function answer({ dir, files }: Request): Promise<string> {
  const names = files.length ? files.map((file) => relative(file, dir)) : (await projectPages(dir)).filter((file) => !isVariant(file));
  if (!names.length) return "No pages to check.";
  const lines: string[] = [];
  for (const file of names.slice(0, 40)) lines.push(await checkPage(dir, file).catch((error) => `- ${file}: could not be checked (${String(error)}).`));
  const bad = lines.filter((line) => !line.includes(": fits, no issues.")).length;
  const head = bad ? `${bad} of ${lines.length} page${lines.length === 1 ? "" : "s"} need fixing (see HOW TO FIX LAYOUT ISSUES):` : `All ${lines.length} page${lines.length === 1 ? "" : "s"} fit.`;
  return [head, ...lines].join("\n");
}

/** Answers the agent's page checks while the app is open. */
export function usePageCheck() {
  useEffect(() => {
    if (!isTauri()) return;
    let off: (() => void) | undefined;
    let alive = true;
    void listen<Request>("kanvas://page-check", (event) => {
      void answer(event.payload)
        .catch((error) => `The page check failed: ${String(error)}`)
        .then((text) => invoke("page_check_reply", { id: event.payload.id, text }));
    }).then((unlisten) => {
      if (alive) off = unlisten;
      else unlisten();
    });
    return () => {
      alive = false;
      off?.();
    };
  }, []);
}
