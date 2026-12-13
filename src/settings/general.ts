/**
 * General settings, kept in local storage. The FPS counter is shown by default; turning it off unmounts it (and stops its frame
 * loop), it is not merely hidden.
 */

import { useSyncExternalStore } from "react";

const FPS_KEY = "kanvas.fps";
const listeners = new Set<() => void>();

export const getShowFps = (): boolean => {
  try {
    return localStorage.getItem(FPS_KEY) !== "0";
  } catch {
    return true;
  }
};

export function setShowFps(on: boolean) {
  try {
    localStorage.setItem(FPS_KEY, on ? "1" : "0");
  } catch {
    /* it just will not be remembered */
  }
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useShowFps = () => useSyncExternalStore(subscribe, getShowFps, getShowFps);
