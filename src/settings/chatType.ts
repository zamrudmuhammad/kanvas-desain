/**
 * The chat typography: the font and size of chat messages. The rest of the app keeps the system font.
 * Stored in local storage and applied as CSS variables on the root element (`--chat-font`, `--chat-size`).
 */

export interface ChatFont {
  id: string;
  label: string;
  stack: string;
}

export const CHAT_FONTS: ChatFont[] = [
  { id: "sf-pro", label: "SF Pro", stack: "var(--font)" },
  { id: "new-york", label: "New York", stack: 'ui-serif, "New York", Georgia, serif' },
  { id: "helvetica-neue", label: "Helvetica Neue", stack: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  { id: "avenir-next", label: "Avenir Next", stack: '"Avenir Next", Avenir, sans-serif' },
  { id: "georgia", label: "Georgia", stack: "Georgia, serif" },
];

export const DEFAULT_CHAT_SIZE = 13.5;
export const CHAT_SIZES = [12, 13, 13.5, 14, 15, 16, 17, 18];

export interface ChatType {
  family: string;
  size: number;
}

const KEY = "kanvas.chatType.v1";
const DEFAULT: ChatType = { family: "sf-pro", size: DEFAULT_CHAT_SIZE };

export function readChatType(): ChatType {
  let raw: Partial<ChatType> = {};
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    // Unreadable storage: fall back to the defaults.
  }
  const family = CHAT_FONTS.find((item) => item.id === raw.family)?.id ?? DEFAULT.family;
  const size = CHAT_SIZES.find((item) => item === raw.size) ?? DEFAULT.size;
  return { family, size };
}

export function applyChatType(value: ChatType = readChatType()) {
  const style = document.documentElement.style;
  const font = CHAT_FONTS.find((item) => item.id === value.family) ?? CHAT_FONTS[0];
  style.setProperty("--chat-font", font.stack);
  style.setProperty("--chat-size", `${value.size}px`);
}

export function saveChatType(value: ChatType) {
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // Not remembered after a restart; the change still applies now.
  }
  applyChatType(value);
}
