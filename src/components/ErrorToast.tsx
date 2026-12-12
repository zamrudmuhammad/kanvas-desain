import { useEffect, useState } from "react";
import { Icon } from "../icons";

export interface ErrorToastItem {
  id: number;
  title: string;
  detail?: string;
}

type Listener = (items: ErrorToastItem[]) => void;

const listeners = new Set<Listener>();
let items: ErrorToastItem[] = [];
let nextId = 1;
const recent = new Map<string, number>();

const emit = () => {
  for (const listener of listeners) listener(items);
};

export function dismissErrorToast(id: number) {
  items = items.filter((item) => item.id !== id);
  emit();
}

/**
 * Show a non-blocking error toast at the top of the window when a background process fails or stalls.
 * Identical messages within 6s are deduplicated so batch failures don't flood the screen.
 */
export function notifyError(title: string, detail?: string) {
  const key = `${title}\n${detail ?? ""}`;
  const now = Date.now();
  const prev = recent.get(key);
  if (prev && now - prev < 6000) return;
  recent.set(key, now);
  const id = nextId++;
  items = [{ id, title, detail }, ...items].slice(0, 3);
  emit();
  window.setTimeout(() => dismissErrorToast(id), 8000);
}

export function ErrorToastHost() {
  const [list, setList] = useState<ErrorToastItem[]>(items);

  useEffect(() => {
    listeners.add(setList);
    return () => {
      listeners.delete(setList);
    };
  }, []);

  if (list.length === 0) return null;

  return (
    <div className="error-toast-host" role="status" aria-live="polite">
      {list.map((toast) => (
        <div key={toast.id} className="error-toast">
          <span className="error-toast-icon" aria-hidden="true">
            <Icon name="alert" size={15} />
          </span>
          <div className="error-toast-body">
            <div className="error-toast-title">{toast.title}</div>
            {toast.detail && <div className="error-toast-detail">{toast.detail}</div>}
          </div>
          <button
            type="button"
            className="error-toast-close"
            aria-label="Tutup notifikasi error"
            onClick={() => dismissErrorToast(toast.id)}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
