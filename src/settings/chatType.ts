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

export const DEFAULT_UI_FONT = "-apple-system, BlinkMacSystemFont, system-ui, sans-serif";

export const UI_FONTS: ChatFont[] = [
  { id: "sf-pro", label: "SF Pro", stack: DEFAULT_UI_FONT },
  { id: "helvetica-neue", label: "Helvetica Neue", stack: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  { id: "avenir-next", label: "Avenir Next", stack: '"Avenir Next", Avenir, sans-serif' },
  { id: "new-york", label: "New York", stack: 'ui-serif, "New York", Georgia, serif' },
];

export const UI_SCALES = [
  { id: "compact", label: "Compact (12 px)", scale: 12 / 13 },
  { id: "default", label: "Default (13 px)", scale: 1 },
  { id: "comfortable", label: "Comfortable (14 px)", scale: 14 / 13 },
  { id: "large", label: "Large (15 px)", scale: 15 / 13 },
] as const;

export type UiScaleId = (typeof UI_SCALES)[number]["id"];

export interface UiType {
  family: string;
  scaleId: UiScaleId;
}

const UI_KEY = "kanvas.uiType.v1";
const DEFAULT_UI: UiType = { family: "sf-pro", scaleId: "default" };

export function readUiType(): UiType {
  let raw: Partial<UiType> = {};
  try {
    raw = JSON.parse(localStorage.getItem(UI_KEY) ?? "{}") ?? {};
  } catch {
    // Unreadable storage: fall back to the defaults.
  }
  const family = UI_FONTS.find((item) => item.id === raw.family)?.id ?? DEFAULT_UI.family;
  const scaleId = UI_SCALES.find((item) => item.id === raw.scaleId)?.id ?? DEFAULT_UI.scaleId;
  return { family, scaleId };
}

export function applyUiType(value: UiType = readUiType()) {
  const style = document.documentElement.style;
  const font = UI_FONTS.find((item) => item.id === value.family) ?? UI_FONTS[0];
  const scale = UI_SCALES.find((item) => item.id === value.scaleId)?.scale ?? 1;
  style.setProperty("--font", font.stack);
  style.setProperty("--ui-scale", String(scale));
}

export function saveUiType(value: UiType) {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(value));
  } catch {
    // Not remembered after a restart; the change still applies now.
  }
  applyUiType(value);
}

export function saveChatType(value: ChatType) {
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // Not remembered after a restart; the change still applies now.
  }
  applyChatType(value);
}
