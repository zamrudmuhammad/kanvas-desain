import type { AgentEventPayload } from "../agent";

export interface QuestionOption {
  label: string;
  description: string;
}

export interface Question {
  id: string;
  question: string;
  options: QuestionOption[];
  /** `upload` asks for files (photos, logos, placeholders) instead of a choice. */
  kind?: "choice" | "upload";
  /** Where uploaded files are kept, inside the project (`assets/moon-app`). */
  folder?: string;
}

export interface Step {
  id: string;
  label: string;
}

interface ItemBase {
  id: string;
  at: number;
}

export type ChatItem =
  | (ItemBase & { kind: "user"; text: string })
  | (ItemBase & { kind: "assistant"; text: string })
  | (ItemBase & { kind: "notice"; tone: "error" | "info"; text: string; retryable?: boolean })
  /** The "Worked for" line a finished run leaves under its message; `at` is when the run ended. */
  | (ItemBase & { kind: "worked"; startedAt: number; steps: Step[] })
  | (ItemBase & {
      kind: "questions";
      questions: Question[];
      answers: Record<string, string>;
      status: "open" | "answered" | "skipped";
    });

export type QuestionsItem = Extract<ChatItem, { kind: "questions" }>;

export interface ChatState {
  title: string;
  items: ChatItem[];
  steps: Step[];
  runId: string | null;
  /** When the current run started. Optional so chats saved before it existed still load. */
  startedAt?: number | null;
  seq: number;
}

export const DEFAULT_CHAT_TITLE = "Proyek baru";

/** Title shown for a session: an empty, never-named session shows `untitled` instead of the default. */
export function displayChatTitle(chat: ChatState, untitled: string): string {
  return chat.items.length === 0 && chat.title === DEFAULT_CHAT_TITLE ? untitled : chat.title;
}

export const initialChat: ChatState = {
  title: DEFAULT_CHAT_TITLE,
  items: [],
  steps: [],
  runId: null,
  seq: 0,
};

export type ChatAction =
  | { type: "send"; runId: string; text: string; at: number }
  | { type: "agent"; runId: string; event: AgentEventPayload; at: number }
  | { type: "done"; runId: string; ok: boolean; stderr: string; at: number }
  | { type: "cancel"; runId: string; at: number }
  | { type: "answer"; itemId: string; questionId: string; value: string }
  | { type: "resolve"; itemId: string; status: "answered" | "skipped" }
  | { type: "rename"; title: string }
  | { type: "reset" };

const QUESTIONS_RE = /<questions>([\s\S]*?)<\/questions>/;

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "send": {
      const hasUser = state.items.some((item) => item.kind === "user");
      const next = append(state, (id) => ({
        kind: "user",
        id,
        at: action.at,
        text: action.text,
      }));
      return {
        ...next,
        runId: action.runId,
        startedAt: action.at,
        steps: [],
        title: hasUser ? state.title : titleFrom(action.text),
      };
    }
    case "agent":
      return action.runId === state.runId
        ? applyAgentEvent(state, action.event, action.at)
        : state;
    case "done": {
      if (action.runId !== state.runId) return state;
      const next = finishRun(state, action.at);
      if (action.ok) return next;
      return append(next, (id) => ({
        kind: "notice",
        id,
        at: action.at,
        tone: "error",
        text: action.stderr || "Agen berhenti sebelum menyelesaikan tugas.",
        retryable: true,
      }));
    }
    case "cancel": {
      if (action.runId !== state.runId) return state;
      return append(finishRun(state, action.at), (id) => ({
        kind: "notice",
        id,
        at: action.at,
        tone: "info",
        text: "Dibatalkan.",
      }));
    }
    case "answer":
      return updateQuestions(state, action.itemId, (item) => ({
        ...item,
        answers: { ...item.answers, [action.questionId]: action.value },
      }));
    case "resolve":
      return updateQuestions(state, action.itemId, (item) => ({
        ...item,
        status: action.status,
      }));
    case "rename": {
      const trimmed = action.title.trim();
      return trimmed === "" ? state : { ...state, title: trimmed };
    }
    case "reset":
      return initialChat;
  }
}

function titleFrom(text: string): string {
  const line = text.split("\n")[0].trim();
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}

function append(state: ChatState, make: (id: string) => ChatItem): ChatState {
  const seq = state.seq + 1;
  return { ...state, seq, items: [...state.items, make(`m${seq}`)] };
}

function addStep(state: ChatState, label: string): ChatState {
  const seq = state.seq + 1;
  return { ...state, seq, steps: [...state.steps, { id: `s${seq}`, label }] };
}

/** Ends the current run. Its "worked" line goes right under the user message that started it. */
function finishRun(state: ChatState, at: number): ChatState {
  const seq = state.seq + 1;
  let start = -1;
  for (let i = state.items.length - 1; i >= 0; i--) {
    if (state.items[i].kind === "user") {
      start = i;
      break;
    }
  }
  const startedAt = state.startedAt ?? (start >= 0 ? state.items[start].at : at);
  const items = [...state.items];
  items.splice(start + 1, 0, { kind: "worked", id: `m${seq}`, at, startedAt, steps: state.steps });
  return { ...state, seq, items, runId: null, startedAt: null, steps: [] };
}

function updateQuestions(
  state: ChatState,
  itemId: string,
  change: (item: QuestionsItem) => QuestionsItem,
): ChatState {
  const items = state.items.map((item) =>
    item.kind === "questions" && item.id === itemId ? change(item) : item,
  );
  return { ...state, items };
}

type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; name: string; input: unknown };

function applyAgentEvent(
  state: ChatState,
  event: AgentEventPayload,
  at: number,
): ChatState {
  if (event.type === "assistant") {
    return contentBlocks(event.message).reduce<ChatState>(
      (acc, block) =>
        block.type === "text"
          ? addText(acc, block.text, at)
          : addStep(acc, describeTool(block.name, block.input)),
      state,
    );
  }
  if (event.type === "result" && event.is_error === true) {
    const text =
      typeof event.result === "string" ? event.result : "Agen melaporkan kesalahan.";
    return append(state, (id) => ({ kind: "notice", id, at, tone: "error", text }));
  }
  return state;
}

function addText(state: ChatState, raw: string, at: number): ChatState {
  const match = QUESTIONS_RE.exec(raw);
  const questions = match ? parseQuestions(match[1]) : null;
  const text = (questions ? raw.replace(QUESTIONS_RE, "") : raw).trim();
  let next = state;
  if (text) {
    next = append(next, (id) => ({ kind: "assistant", id, at, text }));
  }
  if (questions) {
    next = append(next, (id) => ({
      kind: "questions",
      id,
      at,
      questions,
      answers: {},
      status: "open",
    }));
  }
  return next;
}

function contentBlocks(message: unknown): Block[] {
  if (typeof message !== "object" || message === null || !("content" in message)) return [];
  if (!Array.isArray(message.content)) return [];
  const content: unknown[] = message.content;
  const blocks: Block[] = [];
  for (const raw of content) {
    if (typeof raw !== "object" || raw === null || !("type" in raw)) continue;
    if (raw.type === "text" && "text" in raw && typeof raw.text === "string") {
      blocks.push({ type: "text", text: raw.text });
    } else if (raw.type === "tool_use" && "name" in raw && typeof raw.name === "string") {
      blocks.push({
        type: "tool_use",
        name: raw.name,
        input: "input" in raw ? raw.input : undefined,
      });
    }
  }
  return blocks;
}

function describeTool(name: string, input: unknown): string {
  const filePath =
    typeof input === "object" &&
    input !== null &&
    "file_path" in input &&
    typeof input.file_path === "string"
      ? input.file_path
      : undefined;
  const target = filePath?.split(/[\\/]/).pop();
  switch (name) {
    case "Write":
      return target ? `Writing ${target}` : "Writing file";
    case "Edit":
      return target ? `Editing ${target}` : "Editing file";
    case "Read":
      return target ? `Reading ${target}` : "Reading file";
    case "Glob":
    case "Grep":
      return "Searching project";
    case "mcp__kanvas__canvas_list_frames":
      return "Listing canvas frames";
    case "mcp__kanvas__canvas_get_frame":
      return "Inspecting frame";
    case "mcp__kanvas__canvas_create_frame":
      return "Creating frame";
    case "mcp__kanvas__canvas_update_frame":
      return "Updating frame";
    case "mcp__kanvas__canvas_add_elements":
      return "Drawing elements";
    case "mcp__kanvas__canvas_replace_elements":
      return "Updating elements";
    case "mcp__kanvas__canvas_delete_frame":
      return "Deleting frame";
    default:
      return "Preparing step";
  }
}

export function parseQuestions(raw: string): Question[] | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(data) || data.length === 0) return null;
  const entries: unknown[] = data;
  const questions: Question[] = [];
  for (const entry of entries) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      !("id" in entry) ||
      !("question" in entry)
    ) {
      return null;
    }
    const { id, question } = entry;
    const options: unknown = "options" in entry ? entry.options : [];
    const upload = "type" in entry && entry.type === "upload";
    if (typeof id !== "string" || typeof question !== "string" || !Array.isArray(options)) {
      return null;
    }
    if (upload) {
      const folder = "folder" in entry && typeof entry.folder === "string" ? entry.folder : undefined;
      questions.push({ id, question, options: [], kind: "upload", folder });
      continue;
    }
    const choices: unknown[] = options;
    const parsed: QuestionOption[] = [];
    for (const choice of choices) {
      if (typeof choice !== "object" || choice === null || !("label" in choice)) continue;
      if (typeof choice.label !== "string") continue;
      const description =
        "description" in choice && typeof choice.description === "string"
          ? choice.description
          : "";
      parsed.push({ label: choice.label, description });
    }
    if (parsed.length === 0) return null;
    questions.push({ id, question, options: parsed });
  }
  return questions;
}
