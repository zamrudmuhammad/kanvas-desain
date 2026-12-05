import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { projectPages, readProjectHtml, watchProject } from "../agent";

/**
 * Pages of the active project and their HTML. Reloaded when the folder changes: the Rust watcher
 * emits `project-changed` for each write, and events are debounced here. `reload` forces a read,
 * for example when an agent run ends, in case a write event was missed.
 */
export function usePreview(projectDir: string | null) {
  const [pages, setPages] = useState<string[]>([]);
  const [htmls, setHtmls] = useState<Record<string, string>>({});
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    if (projectDir === null) return;
    watchProject(projectDir).catch(() => undefined);
  }, [projectDir]);

  useEffect(() => {
    if (projectDir === null) return;
    let alive = true;
    let timer: number | undefined;
    let off: (() => void) | undefined;
    listen<string>("project-changed", (event) => {
      if (event.payload !== projectDir) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(reload, 150);
    }).then((unlisten) => {
      if (alive) off = unlisten;
      else unlisten();
    });
    return () => {
      alive = false;
      window.clearTimeout(timer);
      off?.();
    };
  }, [projectDir, reload]);

  useEffect(() => {
    if (projectDir === null) {
      setPages([]);
      setHtmls({});
      return;
    }
    let alive = true;
    projectPages(projectDir)
      .then(async (names) => {
        const entries = await Promise.all(
          names.map(async (name) => [name, await readProjectHtml(projectDir, name).catch(() => null)] as const),
        );
        if (!alive) return;
        setPages(names);
        setHtmls(
          Object.fromEntries(
            entries.filter((entry): entry is readonly [string, string] => entry[1] !== null),
          ),
        );
      })
      .catch(() => {
        if (!alive) return;
        setPages([]);
        setHtmls({});
      });
    return () => {
      alive = false;
    };
  }, [projectDir, version]);

  return { pages, htmls, reload };
}
