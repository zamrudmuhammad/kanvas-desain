export type ModelId =
  | "claude-fable-5-2"
  | "claude-opus-5-5"
  | "claude-sonnet-5-5"
  | "claude-haiku-5-5"
  | "claude-opus-5"
  | "claude-sonnet-5"
  | "claude-haiku-4-5";

export type Effort = "low" | "medium" | "high" | "max";

export type Permission = "plan" | "acceptEdits" | "bypassPermissions";

export interface ModelInfo {
  id: ModelId;
  label: string;
  description: string;
  effort: boolean;
}

export const MODELS: ModelInfo[] = [
  {
    id: "claude-fable-5-2",
    label: "Claude Fable 5.2",
    description: "Penalaran berat dan kerja agen jangka panjang",
    effort: true,
  },
  {
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    description: "Coding agentik jangka panjang dan kerja pengetahuan",
    effort: true,
  },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    description: "Kombinasi terbaik antara kecepatan dan kecerdasan",
    effort: true,
  },
  {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    description: "Tugas bervolume tinggi dan sensitif latensi",
    effort: true,
  },
  {
    id: "claude-opus-5",
    label: "Claude Opus 5",
    description: "Model legacy, digantikan Opus 5.5",
    effort: true,
  },
  {
    id: "claude-sonnet-5",
    label: "Claude Sonnet 5",
    description: "Model legacy, digantikan Sonnet 5.5",
    effort: true,
  },
  {
    id: "claude-haiku-4-5",
    label: "Claude Haiku 4.5",
    description: "Model legacy dengan extended thinking",
    effort: false,
  },
];

export const EFFORTS: { value: Effort; label: string }[] = [
  { value: "low", label: "Rendah" },
  { value: "medium", label: "Sedang" },
  { value: "high", label: "Tinggi" },
  { value: "max", label: "Maks" },
];

export const PERMISSIONS: { value: Permission; label: string; description: string }[] = [
  {
    value: "plan",
    label: "Hanya baca",
    description: "Agen menganalisis dan merencanakan, tanpa mengubah berkas",
  },
  {
    value: "acceptEdits",
    label: "Edit otomatis",
    description: "Agen boleh mengubah berkas di folder proyek",
  },
  {
    value: "bypassPermissions",
    label: "Akses penuh",
    description: "Agen menjalankan alat yang diizinkan tanpa konfirmasi",
  },
];

export const DEFAULT_MODEL: ModelId = "claude-sonnet-5-5";
export const DEFAULT_EFFORT: Effort = "high";
export const DEFAULT_PERMISSION: Permission = "acceptEdits";

const BY_ID = Object.fromEntries(MODELS.map((model) => [model.id, model])) as Record<
  ModelId,
  ModelInfo
>;

export function modelInfo(id: ModelId): ModelInfo {
  return BY_ID[id];
}
