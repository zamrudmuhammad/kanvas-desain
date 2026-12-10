import { useCallback, useEffect, useRef, useState } from "react";

const FLASH_MS = 1500;

/** Copies text and remembers which key was copied for a moment, so buttons can flash "Copied". */
export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = useCallback((key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopied(key);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), FLASH_MS);
  }, []);

  return { copied, copy };
}
