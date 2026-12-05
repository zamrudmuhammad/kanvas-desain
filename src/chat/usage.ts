import type { AgentEventPayload } from "../agent";

export const CONTEXT_LIMIT = 1_000_000;

export interface RateWindow {
  utilization: number;
  resetsAt: number | null;
}

export interface UsageStats {
  contextTokens: number;
  cacheTokens: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  toolCalls: number;
  seenMessages: string[];
  seenTools: string[];
  session: RateWindow | null;
  weekly: RateWindow | null;
}

export const EMPTY_USAGE: UsageStats = {
  contextTokens: 0,
  cacheTokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  cost: 0,
  toolCalls: 0,
  seenMessages: [],
  seenTools: [],
  session: null,
  weekly: null,
};

export function applyUsage(prev: UsageStats, event: AgentEventPayload): UsageStats {
  if (event.type === "assistant") return applyAssistant(prev, event.message);
  if (event.type === "result" && typeof event.total_cost_usd === "number") {
    return { ...prev, cost: prev.cost + event.total_cost_usd };
  }
  if (event.type === "rate_limit_event") {
    return {
      ...prev,
      session: findWindow(event, "five_hour", 0) ?? prev.session,
      weekly: findWindow(event, "seven_day", 0) ?? prev.weekly,
    };
  }
  return prev;
}

function applyAssistant(prev: UsageStats, message: unknown): UsageStats {
  const record = asRecord(message);
  if (!record) return prev;
  let next = prev;
  const id = typeof record.id === "string" ? record.id : null;
  if (id !== null && !prev.seenMessages.includes(id)) {
    const usage = asRecord(record.usage);
    const input = num(usage?.input_tokens);
    const cacheRead = num(usage?.cache_read_input_tokens);
    const cacheCreate = num(usage?.cache_creation_input_tokens);
    next = {
      ...prev,
      seenMessages: [...prev.seenMessages, id],
      contextTokens: input + cacheRead + cacheCreate,
      cacheTokens: cacheRead,
      inputTokens: prev.inputTokens + input,
      outputTokens: prev.outputTokens + num(usage?.output_tokens),
    };
  }
  const content: unknown[] = Array.isArray(record.content) ? record.content : [];
  const newTools: string[] = [];
  for (const block of content) {
    const item = asRecord(block);
    if (item?.type !== "tool_use" || typeof item.id !== "string") continue;
    if (next.seenTools.includes(item.id) || newTools.includes(item.id)) continue;
    newTools.push(item.id);
  }
  if (newTools.length === 0) return next;
  return {
    ...next,
    seenTools: [...next.seenTools, ...newTools],
    toolCalls: next.toolCalls + newTools.length,
  };
}

function findWindow(value: unknown, key: string, depth: number): RateWindow | null {
  if (depth > 6 || typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const direct = asRecord(record[key]);
  if (direct && typeof direct.utilization === "number") {
    return {
      utilization: direct.utilization,
      resetsAt: typeof direct.resetsAt === "number" ? direct.resetsAt : null,
    };
  }
  for (const child of Object.values(record)) {
    const found = findWindow(child, key, depth + 1);
    if (found) return found;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function num(value: unknown): number {
  return typeof value === "number" ? value : 0;
}
