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

  /** Adds an empty live URL frame and returns its id. */
  const addUrl = useCallback(() => {
    const id = crypto.randomUUID();
    update((prev) => ({
      ...prev,
      urls: [...prev.urls, { id, url: "", preset: "desktop" }],
    }));
    return id;
  }, [update]);

  return { store, setPreset, setUrl, removeUrl, addUrl, setDesignBox };
}
