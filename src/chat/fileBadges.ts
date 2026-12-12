/** Visual badge & icon mapping per file extension, ported from Paseo's Zamrud theme. */
export type FileVisual =
  | { kind: "badge"; label: string; color: string }
  | { kind: "icon"; name: "image" | "file" | "code"; color: string | null };

const SPECIAL_NAMES: Array<[RegExp, string, string]> = [
  [/package(-lock)?\.json$/i, "NPM", "#cb3837"],
  [/pnpm-lock\.yaml$/i, "PNPM", "#f59e0b"],
  [/tsconfig\.json$/i, "TSC", "#3178c6"],
  [/wrangler\.(toml|jsonc)$/i, "CF", "#f38020"],
  [/readme\.md$/i, "INFO", "#2563eb"],
  [/license$/i, "LIC", "#64748b"],
  [/dockerfile$/i, "DOCK", "#2563eb"],
  [/\.gitignore$/i, "GIT", "#e34c26"],
  [/\.env(\..+)?$/i, "ENV", "#ca8a04"],
  [/agents\.md$/i, "AI", "#8b5cf6"],
  [/claude\.md$/i, "AI", "#d97706"],
];

const EXT_BADGES: Array<[RegExp, string, string]> = [
  [/\.tsx$/i, "TSX", "#3b9fd8"],
  [/\.jsx$/i, "JSX", "#3b9fd8"],
  [/\.ts$/i, "TS", "#3178c6"],
  [/\.(js|mjs|cjs)$/i, "JS", "#ca8a04"],
  [/\.(css|scss)$/i, "CSS", "#a855f7"],
  [/\.html$/i, "HTML", "#e34c26"],
  [/\.jsonc?$/i, "{}", "#16a34a"],
  [/\.mdx$/i, "MDX", "#64748b"],
  [/\.md$/i, "MD", "#64748b"],
  [/\.py$/i, "PY", "#2b7bb9"],
  [/\.(sh|zsh)$/i, "$_", "#16a34a"],
  [/\.astro$/i, "ASTRO", "#ff5d01"],
  [/\.ya?ml$/i, "YML", "#e11d48"],
  [/\.sql$/i, "SQL", "#0891b2"],
  [/\.pdf$/i, "PDF", "#dc2626"],
  [/\.toml$/i, "TOML", "#64748b"],
  [/\.rs$/i, "RS", "#c2410c"],
  [/\.go$/i, "GO", "#0891b2"],
  [/\.php$/i, "PHP", "#7c3aed"],
  [/\.vue$/i, "VUE", "#16a34a"],
  [/\.svelte$/i, "SVLT", "#ea580c"],
  [/\.(png|jpe?g|gif|webp|avif|svg|ico)$/i, "IMG", "#14b8a6"],
  [/\.txt$/i, "TXT", "#64748b"],
  [/\.lock$/i, "LOCK", "#64748b"],
];

export const FILE_PATH_EXTS =
  /\.(ts|tsx|js|jsx|mjs|cjs|astro|css|scss|html|sql|json|jsonc|md|mdx|ya?ml|toml|rs|go|py|sh|zsh|env|vars|svg|png|jpe?g|webp|gif|ico|mp4|mov|pdf|txt|lock)$/i;

export function parseFileRef(raw: string): { label: string; target: string } | null {
  const m = /^([\w@./-]+?)(?::(\d+))?$/.exec(raw.trim());
  if (!m) return null;
  const target = m[1].replace(/^\.\//, "");
  if (!FILE_PATH_EXTS.test(target)) return null;
  const segments = target.split("/");
  const base = segments[segments.length - 1] ?? target;
  const parent = segments.length > 1 ? segments[segments.length - 2] : null;
  return { label: parent ? `${base} · ${parent}` : base, target };
}

export function visualForFile(target: string): FileVisual {
  const clean = target.replace(/^file:\/\//, "");
  for (const [re, label, color] of SPECIAL_NAMES) {
    if (re.test(clean)) return { kind: "badge", label, color };
  }
  for (const [re, label, color] of EXT_BADGES) {
    if (re.test(clean)) return { kind: "badge", label, color };
  }
  return { kind: "icon", name: "file", color: null };
}
