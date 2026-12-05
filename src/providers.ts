import { DEFAULT_MODEL, MODELS } from "./models";

/** Provider id of the built-in Claude Code runner. */
export const CLAUDE = "claude";
export const OPENAI_BASE_URL = "https://api.openai.com/v1";

export interface Selection {
  provider: string;
  model: string;
}

export const DEFAULT_SELECTION: Selection = { provider: CLAUDE, model: DEFAULT_MODEL };

export interface ProviderModel {
  id: string;
  label: string;
  description: string;
}

export interface Provider {
  id: string;
  name: string;
  /** Only "claude" has a runner. Other kinds can be configured but cannot send yet. */
  kind: "claude" | "openai" | "compatible";
  baseUrl: string;
  models: ProviderModel[];
}

export const CLAUDE_PROVIDER: Provider = {
  id: CLAUDE,
  name: "Claude",
  kind: "claude",
  baseUrl: "",
  models: MODELS.map((item) => ({ id: item.id, label: item.label, description: item.description })),
};

const STORAGE_KEY = "kanvas.providers.v1";

export function loadProviders(): Provider[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as Provider[]) : [];
  } catch {
    return [];
  }
}

export function saveProviders(list: Provider[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

/** Comma or newline separated model ids, for example "gpt-4.1, gpt-4o-mini". */
export function parseModelList(text: string): ProviderModel[] {
  return text
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter((item) => item !== "")
    .map((id) => ({ id, label: id, description: "" }));
}
