import { useCallback, useEffect, useState } from "react";
import { EMPTY_STORE, loadFrames, saveFrames, type DesignBox, type FrameStore } from "./frames";

/** Canvas state of the active project. Every change is saved at once. */
export function useFrames(projectDir: string | null) {
  const [store, setStore] = useState<FrameStore>(EMPTY_STORE);

  useEffect(() => {
    setStore(projectDir === null ? EMPTY_STORE : loadFrames(projectDir));
  }, [projectDir]);

  const update = useCallback(
    (change: (previous: FrameStore) => FrameStore) => {
      setStore((previous) => {
        const next = change(previous);
        if (projectDir !== null) saveFrames(projectDir, next);
        return next;
      });
    },
    [projectDir],
  );

  const setPreset = useCallback(
    (key: string, preset: string) => {
      update((prev) => {
        if (key.startsWith("url:")) {
          const id = key.slice(4);
          return {
            ...prev,
            urls: prev.urls.map((item) => (item.id === id ? { ...item, preset } : item)),
          };
        }
        return { ...prev, presets: { ...prev.presets, [key.slice(5)]: preset } };
      });
    },
    [update],
  );

  const setUrl = useCallback(
    (id: string, url: string) => {
      update((prev) => ({
        ...prev,
        urls: prev.urls.map((item) => (item.id === id ? { ...item, url } : item)),
      }));
    },
    [update],
  );

  const removeUrl = useCallback(
    (id: string) => {
      update((prev) => ({ ...prev, urls: prev.urls.filter((item) => item.id !== id) }));
    },
    [update],
  );

  const setDesignBox = useCallback(
    (key: string, box: DesignBox) => {
      update((prev) => ({
        ...prev,
        design: { ...prev.design, [key]: { ...prev.design?.[key], ...box } },
      }));
    },
    [update],
  );

  /** Keeps where sections start, so a section does not move when others are added. */
  const setSectionOrigins = useCallback(
    (origins: Record<string, { x: number; y: number }>) => {
      update((prev) => ({ ...prev, sections: { ...prev.sections, ...origins } }));
    },
    [update],
  );

  /** The distance between the pages of a section on one axis: a share of the usual gap (1 puts it back). */
  const setSectionGap = useCallback(
    (id: string, axis: "x" | "y", value: number) => {
      update((prev) => {
        const old = prev.gaps?.[id];
        // An earlier version kept one number for both axes.
        const now: { x?: number; y?: number } = typeof old === "number" ? { x: old, y: old } : { ...old };
        if (Math.abs(value - 1) < 0.001) delete now[axis];
        else now[axis] = Math.round(value * 100) / 100;
        const gaps = { ...prev.gaps };
        if (now.x === undefined && now.y === undefined) delete gaps[id];
        else gaps[id] = now;
        return { ...prev, gaps };
      });
    },
    [update],
  );

  /** Moves a section as a whole: where it starts, and every page of it the user had placed by hand. */
  const moveSection = useCallback(
    (id: string, origin: { x: number; y: number }, dx: number, dy: number, keys: string[]) => {
      update((prev) => {
        const design = { ...prev.design };
        for (const key of keys) {
          const box = design[key];
          if (box?.x !== undefined && box?.y !== undefined) design[key] = { ...box, x: Math.round(box.x + dx), y: Math.round(box.y + dy) };
        }
        return { ...prev, design, sections: { ...prev.sections, [id]: { x: Math.round(origin.x + dx), y: Math.round(origin.y + dy) } } };
      });
    },
    [update],
  );

  /** Lets a section lay its pages out again: none of them stays where it was put by hand. */
  const arrangeSection = useCallback(
    (keys: string[]) => {
      update((prev) => {
        const design = { ...prev.design };
        for (const key of keys) {
          const box = design[key];
          if (!box) continue;
          const { x: _x, y: _y, ...rest } = box;
          design[key] = rest;
        }
        return { ...prev, design };
      });
    },
    [update],
  );

  /** Adds an empty live URL frame and returns its id. */
  const addUrl = useCallback(() => {
    const id = crypto.randomUUID();
    update((prev) => ({
      ...prev,
      urls: [...prev.urls, { id, url: "", preset: "desktop" }],
    }));
    return id;
  }, [update]);

  const setFlowStart = useCallback(
    (sectionId: string, pageKey: string) => {
      update((prev) => ({
        ...prev,
        flowStarts: { ...prev.flowStarts, [sectionId]: pageKey },
      }));
    },
    [update],
  );

  const restoreStore = useCallback(
    (snapshot: FrameStore) => {
      setStore(snapshot);
      if (projectDir !== null) saveFrames(projectDir, snapshot);
    },
    [projectDir],
  );

  return { store, restoreStore, setPreset, setUrl, removeUrl, addUrl, setDesignBox, setSectionOrigins, setSectionGap, moveSection, arrangeSection, setFlowStart };
}
