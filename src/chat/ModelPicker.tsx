import { useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { ClaudeLogo, Icon } from "../icons";
import { EFFORTS, modelInfo, type Effort, type ModelId } from "../models";
import { OPENAI_BASE_URL, parseModelList, type Provider, type Selection } from "../providers";
import { useDismiss } from "./useDismiss";

interface ModelPickerProps {
  selection: Selection;
  providers: Provider[];
  effort: Effort;
  onSelect: (selection: Selection) => void;
  onEffort: (effort: Effort) => void;
  onAddProvider: (provider: Provider) => void;
}

interface Anchor {
  left: number;
  bottom: number;
}

function subtitle(provider: Provider): string {
  if (provider.kind === "claude") return "Claude Code, login lewat CLI";
  if (provider.kind === "openai") return "OpenAI API";
  return provider.baseUrl || "OpenAI-compatible";
}

function shortModelLabel(label: string, providerName: string): string {
  const prefix = `${providerName} `;
  return label.toLowerCase().startsWith(prefix.toLowerCase()) ? label.slice(prefix.length) : label;
}

/** Provider rail on the left, models of the chosen provider on the right. The popover is fixed to the trigger so the chat card's clipping does not cut it. */
export function ModelPicker({
  selection,
  providers,
  effort,
  onSelect,
  onEffort,
  onAddProvider,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [shownId, setShownId] = useState(selection.provider);
  const [query, setQuery] = useState("");
  const [anchor, setAnchor] = useState<Anchor>({ left: 0, bottom: 0 });
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useDismiss(
    open,
    root,
    () => {
      setOpen(false);
      setAdding(false);
    },
    pop,
  );

  const selected = providers.find((item) => item.id === selection.provider) ?? providers[0];
  const shown = providers.find((item) => item.id === shownId) ?? selected;
  const label = selected?.models.find((item) => item.id === selection.model)?.label ?? selection.model;
  const supportsEffort = selected?.kind === "claude" && modelInfo(selection.model as ModelId).effort;

  const visible = useMemo(() => {
    const models = shown?.models ?? [];
    const term = query.trim().toLowerCase();
    if (term === "") return models;
    return models.filter((item) => `${item.label} ${item.description}`.toLowerCase().includes(term));
  }, [shown, query]);

  if (shown === undefined) return null;

  const toggle = () => {
    if (!open) {
      const rect = trigger.current?.getBoundingClientRect();
      if (rect) setAnchor({ left: Math.max(8, rect.left), bottom: window.innerHeight - rect.top + 8 });
      setShownId(selection.provider);
      setAdding(false);
    }
    setOpen(!open);
  };

  const choose = (providerId: string, modelId: string) => {
    onSelect({ provider: providerId, model: modelId });
    setOpen(false);
    setQuery("");
  };

  const save = (provider: Provider) => {
    onAddProvider(provider);
    setShownId(provider.id);
    setAdding(false);
  };

  return (
    <div className="model-picker" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="model-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        {providers.find((p) => p.id === selection.provider)?.kind === "claude" ? (
          <ClaudeLogo size={14} />
        ) : (
          <Icon name="sparkle" size={14} />
        )}
        <span className="trigger-label">{label}</span>
        <span className="chevron">
          <Icon name="chevronDown" size={14} />
        </span>
      </button>
      {/* Portalled to the body: an ancestor with a transform or contain would make `fixed` relative to itself, not the screen. */}
      {open &&
        createPortal(
        <div
          ref={pop}
          className="mp-pop"
          role="dialog"
          aria-label="Pilih model"
          style={{ left: anchor.left, bottom: anchor.bottom }}
        >
          <nav className="mp-rail" aria-label="Penyedia">
            {providers.map((provider) => (
              <button
                key={provider.id}
                type="button"
                className="mp-avatar"
                aria-label={provider.name}
                title={provider.name}
                aria-pressed={!adding && provider.id === shown.id}
                onClick={() => {
                  setShownId(provider.id);
                  setAdding(false);
                }}
              >
                {provider.kind === "claude" ? (
                  <ClaudeLogo size={16} />
                ) : (
                  provider.name.charAt(0).toUpperCase()
                )}
              </button>
            ))}
            <button
              type="button"
              className="mp-avatar"
              aria-label="Tambah penyedia"
              title="Tambah penyedia"
              aria-pressed={adding}
              onClick={() => setAdding(true)}
            >
              <Icon name="plus" size={14} />
            </button>
          </nav>

          {adding ? (
            <ProviderForm onCancel={() => setAdding(false)} onSave={save} />
          ) : (
            <div className="mp-main">
              <div className="mp-head">
                <span className="mp-title">{shown.name}</span>
                <span className="mp-sub">{subtitle(shown)}</span>
              </div>
              <label className="mp-search">
                <Icon name="search" size={14} />
                <input
                  type="text"
                  value={query}
                  placeholder="Cari model"
                  aria-label="Cari model"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              <div className="mp-list" role="listbox" aria-label="Model">
                {visible.length === 0 && (
                  <p className="mp-empty">Belum ada model. Tambahkan lewat tombol +.</p>
                )}
                {visible.map((item) => {
                  const isSelected = shown.id === selection.provider && item.id === selection.model;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className="mp-row"
                      onClick={() => choose(shown.id, item.id)}
                    >
                      {shown.kind === "claude" && <ClaudeLogo size={15} />}
                      <span className="mp-row-text">
                        <span className="mp-row-name">{shortModelLabel(item.label, shown.name)}</span>
                      </span>
                      {isSelected && <Icon name="check" size={15} />}
                    </button>
                  );
                })}
              </div>
              <div className="mp-foot">
                {shown.kind === "claude" && supportsEffort ? (
                  <EffortSlider effort={effort} onChange={onEffort} />
                ) : (
                  <span>{shown.kind === "claude" ? "Model ini tanpa reasoning" : "Runner belum tersedia"}</span>
                )}
              </div>
            </div>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}

interface EffortSliderProps {
  effort: Effort;
  onChange: (effort: Effort) => void;
}

function EffortSlider({ effort, onChange }: EffortSliderProps) {
  const index = Math.max(
    0,
    EFFORTS.findIndex((item) => item.value === effort),
  );
  const max = EFFORTS.length - 1;
  const ratio = max > 0 ? index / max : 0;
  const current = EFFORTS[index] ?? EFFORTS[0];

  return (
    <div className="mp-effort">
      <span className="mp-effort-heading">Reasoning effort</span>
      <span className="mp-effort-value">{current.label}</span>
      <div className="mp-effort-track" style={{ "--ratio": ratio } as React.CSSProperties}>
        <div className="mp-effort-fill" aria-hidden="true" />
        {EFFORTS.map((item, idx) => {
          const stepRatio = max > 0 ? idx / max : 0;
          const state = idx < index ? "is-filled" : idx === index ? "is-current" : "is-empty";
          return (
            <span
              key={item.value}
              className={`mp-effort-dot ${state}`}
              style={{ "--step": stepRatio } as React.CSSProperties}
              aria-hidden="true"
            />
          );
        })}
        <span className="mp-effort-thumb" aria-hidden="true" />
        <input
          type="range"
          className="mp-effort-input"
          min={0}
          max={max}
          step={1}
          value={index}
          aria-label="Reasoning effort"
          aria-valuetext={current.label}
          onChange={(event) => {
            const next = EFFORTS[Number(event.target.value)];
            if (next) onChange(next.value);
          }}
        />
      </div>
    </div>
  );
}

interface ProviderFormProps {
  onCancel: () => void;
  onSave: (provider: Provider) => void;
}

function ProviderForm({ onCancel, onSave }: ProviderFormProps) {
  const [kind, setKind] = useState<"openai" | "compatible">("openai");
  const [name, setName] = useState("ChatGPT");
  const [baseUrl, setBaseUrl] = useState(OPENAI_BASE_URL);
  const [models, setModels] = useState("");
  const list = parseModelList(models);
  const ready = name.trim() !== "" && list.length > 0 && (kind === "openai" || baseUrl.trim() !== "");

  const pickKind = (next: "openai" | "compatible") => {
    setKind(next);
    setName(next === "openai" ? "ChatGPT" : "");
    setBaseUrl(next === "openai" ? OPENAI_BASE_URL : "");
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready) return;
    onSave({
      id: crypto.randomUUID(),
      name: name.trim(),
      kind,
      baseUrl: kind === "openai" ? OPENAI_BASE_URL : baseUrl.trim(),
      models: list,
    });
  };

  return (
    <form className="mp-form" onSubmit={submit}>
      <div className="mp-head">
        <span className="mp-title">Tambah penyedia</span>
        <span className="mp-sub">Kunci API belum disimpan di versi ini.</span>
      </div>
      <label className="mp-radio">
        <input
          type="radio"
          name="provider-kind"
          value="openai"
          checked={kind === "openai"}
          onChange={() => pickKind("openai")}
        />
        ChatGPT / OpenAI
      </label>
      <label className="mp-radio">
        <input
          type="radio"
          name="provider-kind"
          value="compatible"
          checked={kind === "compatible"}
          onChange={() => pickKind("compatible")}
        />
        OpenAI-compatible
      </label>
      <label>
        Nama
        <input type="text" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {kind === "compatible" && (
        <label>
          Base URL
          <input
            type="text"
            value={baseUrl}
            placeholder="https://api.contoh.com/v1"
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        </label>
      )}
      <label>
        Model, pisahkan dengan koma
        <textarea
          rows={3}
          value={models}
          placeholder="gpt-4.1, gpt-4o-mini"
          onChange={(event) => setModels(event.target.value)}
        />
      </label>
      <div className="mp-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>
          Batal
        </button>
        <button type="submit" className="btn primary" disabled={!ready}>
          Simpan
        </button>
      </div>
    </form>
  );
}
