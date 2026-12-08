import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { Icon } from "../icons";
import { PERMISSIONS, type Effort, type Permission } from "../models";
import type { Provider, Selection } from "../providers";
import { ContextRing } from "./ContextRing";
import { ModelPicker } from "./ModelPicker";
import { OptionMenu } from "./OptionMenu";
import type { UsageStats } from "./usage";

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechConstructor = new () => SpeechRecognitionLike;

function speechConstructor(): SpeechConstructor | null {
  const scope = window as unknown as {
    SpeechRecognition?: SpeechConstructor;
    webkitSpeechRecognition?: SpeechConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

/** Name for a pasted image. attachFile adds a numeric prefix when the name is already taken. */
function pastedName(file: File): string {
  const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1] || "png";
  const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
  return `tempel-${stamp}.${ext}`;
}

export interface SelectedFrameInfo {
  key: string;
  kind: "design" | "url";
  label: string;
  meta: string;
  promptInfo: string;
}

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  running: boolean;
  disabled: boolean;
  selection: Selection;
  providers: Provider[];
  effort: Effort;
  permission: Permission;
  onSelect: (selection: Selection) => void;
  onEffort: (effort: Effort) => void;
  onAddProvider: (provider: Provider) => void;
  onPermission: (permission: Permission) => void;
  usage: UsageStats;
  onRefreshStatus: () => void;
  attachments: string[];
  selectedFrame?: SelectedFrameInfo | null;
  externalThumbs?: Record<string, string>;
  focusNonce?: number;
  onAttach: (files: File[]) => Promise<string[]>;
  onDetach: (name: string) => void;
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  running,
  disabled,
  selection,
  providers,
  effort,
  permission,
  onSelect,
  onEffort,
  onAddProvider,
  onPermission,
  usage,
  onRefreshStatus,
  attachments,
  selectedFrame,
  externalThumbs,
  focusNonce,
  onAttach,
  onDetach,
}: ComposerProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const recognizer = useRef<SpeechRecognitionLike | null>(null);
  const [listening, setListening] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const speech = speechConstructor();

  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value]);

  useEffect(() => {
    if (focusNonce) field.current?.focus();
  }, [focusNonce]);

  // Previews of attachments that were sent or removed are released here.
  useEffect(() => {
    setThumbs((prev) => {
      const stale = Object.keys(prev).filter((name) => !attachments.includes(name));
      if (stale.length === 0) return prev;
      const next = { ...prev };
      for (const name of stale) {
        URL.revokeObjectURL(next[name]);
        delete next[name];
      }
      return next;
    });
  }, [attachments]);

  const attachPasted = async (image: File) => {
    const [stored] = await onAttach([new File([image], pastedName(image), { type: image.type })]);
    if (stored === undefined) return;
    const url = URL.createObjectURL(image);
    setThumbs((prev) => ({ ...prev, [stored]: url }));
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
    if (images.length === 0) return;
    event.preventDefault();
    for (const image of images) void attachPasted(image);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onSubmit();
    }
  };

  const toggleMic = () => {
    if (listening) {
      recognizer.current?.stop();
      return;
    }
    if (!speech) return;
    const recognition = new speech();
    const base = value.trimEnd();
    const prefix = base === "" ? "" : `${base} `;
    recognition.lang = "id-ID";
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const spoken = Array.from(event.results)
        .map((result) => result[0].transcript)
        .join(" ");
      onChange(`${prefix}${spoken}`);
    };
    recognition.onend = () => {
      recognizer.current = null;
      setListening(false);
    };
    recognizer.current = recognition;
    recognition.start();
    setListening(true);
  };

  return (
    <div className="composer">
      {selectedFrame && (
        <div className="composer-context" title={selectedFrame.promptInfo}>
          <Icon name={selectedFrame.kind === "design" ? "file" : "monitor"} size={12} />
          <span className="composer-context-label">{selectedFrame.label}</span>
          <span className="composer-context-meta">{selectedFrame.meta}</span>
        </div>
      )}
      {attachments.length > 0 && (
        <div className="attach-chips">
          {attachments.map((name) => {
            const thumb = thumbs[name] ?? externalThumbs?.[name];
            return (
              <span key={name} className={thumb ? "attach-card" : "attach-chip"}>
                {thumb ? (
                  <>
                    <img src={thumb} alt={name} />
                    <span className="attach-name">{name}</span>
                  </>
                ) : (
                  <span>{name}</span>
                )}
                <button
                  type="button"
                  className="icon-btn small"
                  aria-label={`Hapus ${name}`}
                  onClick={() => onDetach(name)}
                >
                  <Icon name="x" size={12} />
                </button>
              </span>
            );
          })}
        </div>
      )}
      <textarea
        ref={field}
        rows={1}
        value={value}
        disabled={disabled}
        aria-label="Pesan"
        placeholder={running ? "Agen sedang bekerja..." : "Tulis pesan untuk agen"}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
      <div className="composer-bar">
        <div className="composer-group">
          <button
            type="button"
            className="icon-btn"
            aria-label="Lampirkan berkas"
            title="Lampirkan berkas"
            onClick={() => fileInput.current?.click()}
          >
            <Icon name="plus" size={16} />
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (files.length > 0) void onAttach(files);
            }}
          />
          <ModelPicker
            selection={selection}
            providers={providers}
            effort={effort}
            onSelect={onSelect}
            onEffort={onEffort}
            onAddProvider={onAddProvider}
          />
          <OptionMenu
            icon="bellOff"
            ariaLabel="Izin"
            value={permission}
            options={PERMISSIONS}
            onChange={onPermission}
          />
        </div>
        <div className="composer-group composer-end">
          <ContextRing usage={usage} onRefresh={onRefreshStatus} />
          <button
            type="button"
            className={listening ? "icon-btn active" : "icon-btn"}
            aria-label={listening ? "Berhenti merekam" : "Rekam suara"}
            title={speech ? (listening ? "Berhenti merekam" : "Rekam suara") : "Perekaman suara tidak tersedia"}
            disabled={speech === null}
            onClick={toggleMic}
          >
            <Icon name="mic" size={16} />
          </button>
          {running ? (
            <button type="button" className="send stop" aria-label="Hentikan" onClick={onStop}>
              <Icon name="stop" size={12} fill />
            </button>
          ) : (
            <button
              type="button"
              className="send"
              aria-label="Kirim"
              disabled={disabled || value.trim() === ""}
              onClick={onSubmit}
            >
              <Icon name="arrowUp" size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
