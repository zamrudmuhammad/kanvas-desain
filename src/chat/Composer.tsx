import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useLang } from "../i18n";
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

/** One annotation: the picture of the element (`attachment`), the user's feedback, and an optional photo the user added to it. */
export interface AnnotateTag {
  id: number;
  label: string;
  description?: string;
  attachment?: string;
  photo?: string;
}

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onSteer?: () => void;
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
  annotateTags?: AnnotateTag[];
  selectedFrames?: SelectedFrameInfo[];
  externalThumbs?: Record<string, string>;
  focusNonce?: number;
  onAttach: (files: File[]) => Promise<string[]>;
  onDetach: (name: string) => void;
  onRemoveAnnotate?: (id: number) => void;
  /** The feedback of an annotation, edited in its card. */
  onEditAnnotate?: (id: number, description: string) => void;
  onClearSelectedFrame?: () => void;
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onSteer,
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
  annotateTags = [],
  selectedFrames = [],
  externalThumbs,
  focusNonce,
  onAttach,
  onDetach,
  onRemoveAnnotate,
  onEditAnnotate,
  onClearSelectedFrame,
}: ComposerProps) {
  const { tr } = useLang();
  const field = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const recognizer = useRef<SpeechRecognitionLike | null>(null);
  const [listening, setListening] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  /** The picture of an annotation shown full size, and the card whose feedback is being edited. */
  const [shown, setShown] = useState<{ src: string; alt: string } | null>(null);
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  /** Escape drops an edit: the blur that follows must not save it. */
  const discardEdit = useRef(false);
  useEffect(() => {
    if (!shown) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setShown(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown]);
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

  // The pictures of annotations travel with their card, not as loose attachments.
  const annotationFiles = new Set(annotateTags.flatMap((tag) => [tag.attachment, tag.photo]).filter((name): name is string => !!name));
  const plainAttachments = attachments.filter((name) => !annotationFiles.has(name));
  const thumbOf = (name?: string) => (name ? (thumbs[name] ?? externalThumbs?.[name]) : undefined);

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
      if (running && (event.metaKey || event.ctrlKey)) {
        onSteer?.();
      } else {
        onSubmit();
      }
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
      {selectedFrames.length > 0 && (
        <div className="composer-context-list">
          {selectedFrames.map((frame, index) => (
            <div key={frame.key} className="composer-context" title={frame.promptInfo}>
              <Icon name={frame.kind === "design" ? "file" : "monitor"} size={12} />
              <span className="composer-context-label">{frame.label}</span>
              <span className="composer-context-meta">{frame.meta}</span>
              {onClearSelectedFrame && index === selectedFrames.length - 1 && (
                <button
                  type="button"
                  className="composer-context-clear"
                  aria-label={tr("Clear selection", "Lepas pilihan")}
                  title={tr("Clear selection", "Lepas pilihan")}
                  onClick={onClearSelectedFrame}
                >
                  <Icon name="x" size={11} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {plainAttachments.length > 0 && (
        <div className="attach-chips">
          {plainAttachments.map((name) => {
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
      {annotateTags.length > 0 && (
        // A stack of annotation cards right above the field: the newest on top, the stack grows upward.
        <div className="annotate-tray" role="list" aria-label={tr("Annotations", "Anotasi")}>
          {annotateTags.map((tag) => {
            const shot = thumbOf(tag.attachment);
            const photo = thumbOf(tag.photo);
            const isEditing = editing?.id === tag.id;
            const finish = (save: boolean) => {
              if (editing && editing.id === tag.id && save && onEditAnnotate) onEditAnnotate(tag.id, editing.text);
              setEditing(null);
            };
            return (
              <div key={tag.id} role="listitem" className="annotate-card">
                <div className="annotate-shot">
                  {shot ? (
                    <button
                      type="button"
                      className="annotate-zoom"
                      aria-label={tr("Preview the picture", "Lihat gambar")}
                      onClick={() => setShown({ src: shot, alt: tag.label })}
                    >
                      <img src={shot} alt="" />
                    </button>
                  ) : (
                    <Icon name="annotate" size={14} />
                  )}
                  {photo && (
                    <button
                      type="button"
                      className="annotate-photo"
                      aria-label={tr("Preview the photo", "Lihat foto")}
                      onClick={() => setShown({ src: photo, alt: tr("Photo", "Foto") })}
                    >
                      <img src={photo} alt="" />
                    </button>
                  )}
                </div>
                <div className="annotate-body">
                  <span className="annotate-where" title={tag.label}>
                    {tag.label}
                  </span>
                  {isEditing ? (
                    <textarea
                      className="annotate-feedback-input"
                      rows={2}
                      autoFocus
                      value={editing.text}
                      aria-label={tr("Edit the annotation text", "Edit teks anotasi")}
                      placeholder={tr("Write what to change…", "Tulis yang ingin diubah…")}
                      onChange={(event) => setEditing({ id: tag.id, text: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          finish(true);
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          discardEdit.current = true;
                          finish(false);
                        }
                      }}
                      onBlur={() => {
                        if (discardEdit.current) {
                          discardEdit.current = false;
                          return;
                        }
                        finish(true);
                      }}
                    />
                  ) : (
                    <span className={tag.description ? "annotate-feedback" : "annotate-feedback empty"}>
                      {tag.description || tr("Picture only, no note", "Hanya gambar, tanpa catatan")}
                    </span>
                  )}
                </div>
                <div className="annotate-actions">
                  {isEditing ? (
                    <>
                      {/* Mouse-down does not take the focus off the field, so the field's own save-on-blur does not race the click. */}
                      <button
                        type="button"
                        className="icon-btn small annotate-confirm"
                        aria-label={tr("Done editing", "Selesai edit")}
                        title={tr("Done", "Selesai")}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => finish(true)}
                      >
                        <Icon name="check" size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn small"
                        aria-label={tr("Cancel editing", "Batal edit")}
                        title={tr("Cancel", "Batal")}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          discardEdit.current = true;
                          finish(false);
                        }}
                      >
                        <Icon name="x" size={11} />
                      </button>
                    </>
                  ) : (
                    <>
                      {onEditAnnotate && (
                        <button
                          type="button"
                          className="icon-btn small"
                          aria-label={tr(`Edit the text of ${tag.label}`, `Edit teks ${tag.label}`)}
                          title={tr("Edit the text", "Edit teks")}
                          onClick={() => {
                            discardEdit.current = false;
                            setEditing({ id: tag.id, text: tag.description ?? "" });
                          }}
                        >
                          <Icon name="edit" size={12} />
                        </button>
                      )}
                      {onRemoveAnnotate && (
                        <button
                          type="button"
                          className="icon-btn small"
                          aria-label={tr(`Remove annotation ${tag.label}`, `Hapus anotasi ${tag.label}`)}
                          onClick={() => onRemoveAnnotate(tag.id)}
                        >
                          <Icon name="x" size={11} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {shown &&
        createPortal(
          <div className="annotate-preview" role="dialog" aria-label={shown.alt} onClick={() => setShown(null)}>
            <img src={shown.src} alt={shown.alt} onClick={(event) => event.stopPropagation()} />
          </div>,
          document.body,
        )}
      <textarea
        ref={field}
        rows={1}
        value={value}
        disabled={disabled}
        aria-label={tr("Message", "Pesan")}
        placeholder={
          running
            ? tr("Agent is working...", "Agen sedang bekerja...")
            : tr("Message the agent...", "Tulis pesan untuk agen")
        }
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
      <div className="composer-bar">
        <div className="composer-group">
          <button
            type="button"
            className="icon-btn"
            aria-label={tr("Attach files", "Lampirkan berkas")}
            title={tr("Attach files", "Lampirkan berkas")}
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
            aria-label={listening ? tr("Stop recording", "Berhenti merekam") : tr("Voice input", "Rekam suara")}
            title={
              speech
                ? listening
                  ? tr("Stop recording", "Berhenti merekam")
                  : tr("Voice input", "Rekam suara")
                : tr("Voice input unavailable", "Perekaman suara tidak tersedia")
            }
            disabled={speech === null}
            onClick={toggleMic}
          >
            <Icon name="mic" size={16} />
          </button>
          {running && (value.trim() !== "" || annotateTags.length > 0) && (
            <button
              type="button"
              className="send queue-steer"
              aria-label={tr(
                "Click to queue, ⌘-click or ⌘Enter to steer",
                "Klik untuk antre, ⌘-klik atau ⌘Enter untuk langsung kirim",
              )}
              data-tooltip={tr(
                "Click to queue, ⌘-click or ⌘Enter to steer",
                "Klik untuk antre, ⌘-klik atau ⌘Enter untuk langsung kirim",
              )}
              data-tooltip-align="right"
              disabled={disabled}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey) {
                  onSteer?.();
                } else {
                  onSubmit();
                }
              }}
            >
              <Icon name="cornerUpRight" size={16} />
            </button>
          )}
          {running ? (
            <button type="button" className="send stop" aria-label={tr("Stop", "Hentikan")} onClick={onStop}>
              <Icon name="stop" size={12} fill />
            </button>
          ) : (
            <button
              type="button"
              className="send"
              aria-label={tr("Send", "Kirim")}
              disabled={disabled || (value.trim() === "" && annotateTags.length === 0)}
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
