import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { Icon } from "../icons";
import { useLang } from "../i18n";
import type { QuestionsItem } from "./model";

interface QuestionDockProps {
  item: QuestionsItem;
  onAnswer: (itemId: string, questionId: string, value: string) => void;
  onSubmit: (item: QuestionsItem, extra?: Record<string, string>) => void;
  /** Keeps chosen files in the project under `folder`, one subfolder per kind, and says where each went. */
  onSaveAssets: (files: { file: File; role: string }[], folder: string) => Promise<{ path: string; role: string }[]>;
  onSkip: (itemId: string) => void;
}

/** What an uploaded file is for: it picks the subfolder, and tells the agent how to use the picture. */
const ROLES: { id: string; label: string }[] = [
  { id: "logo", label: "Logo" },
  { id: "hero", label: "Hero / cover" },
  { id: "product", label: "Product" },
  { id: "people", label: "People / team" },
  { id: "gallery", label: "Gallery" },
  { id: "reference", label: "Reference (inspiration)" },
  { id: "other", label: "Other" },
];

interface Asset {
  id: number;
  file: File;
  url: string;
  role: string;
}

/** A guess at what a file is for, from its name, so most uploads need no choosing. */
const guessRole = (name: string) => {
  const text = name.toLowerCase();
  if (/logo|brand|icon/.test(text)) return "logo";
  if (/hero|cover|banner|header/.test(text)) return "hero";
  if (/product|produk|item/.test(text)) return "product";
  if (/team|tim|people|portrait|staff/.test(text)) return "people";
  if (/ref|inspo|moodboard|screenshot|screen shot/.test(text)) return "reference";
  return "gallery";
};

/**
 * The agent's questions, one per step, docked above the composer. Next slides to the following
 * question. The last step submits every answer as one message.
 */
export function QuestionDock({ item, onAnswer, onSubmit, onSaveAssets, onSkip }: QuestionDockProps) {
  const { tr } = useLang();
  const [assets, setAssets] = useState<Asset[]>([]);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const nextAsset = useRef(1);
  const assetsRef = useRef(assets);
  assetsRef.current = assets;
  useEffect(() => () => assetsRef.current.forEach((asset) => URL.revokeObjectURL(asset.url)), []);
  const addFiles = (list: FileList | File[] | null) => {
    const images = Array.from(list ?? []).filter((file) => file.type.startsWith("image/"));
    if (images.length === 0) return;
    setAssets((prev) => [...prev, ...images.map((file) => ({ id: nextAsset.current++, file, url: URL.createObjectURL(file), role: guessRole(file.name) }))]);
  };
  const dropFiles = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };
  const [step, setStep] = useState(0);
  const advance = useRef(0);
  useEffect(() => () => window.clearTimeout(advance.current), []);
  const total = item.questions.length;
  if (total === 0) return null;

  const index = Math.min(step, total - 1);
  const last = index === total - 1;
  const answerOf = (questionId: string) => item.answers[questionId] ?? "";
  const isUpload = (questionId: string) => item.questions.find((question) => question.id === questionId)?.kind === "upload";
  // A step that asks for files can be left empty: the agent then uses placeholders.
  const answered = (questionId: string) => isUpload(questionId) || answerOf(questionId).trim() !== "";
  const complete = item.questions.every((question) => answered(question.id));
  const current = item.questions[index];

  /** Keeps the chosen files, tells the agent where they are and what each is for, and sends all the answers. */
  const submit = async () => {
    const upload = item.questions.find((question) => question.kind === "upload");
    if (!upload || assets.length === 0) {
      onSubmit(item, upload ? { [upload.id]: "No files: use clearly marked placeholders where a photo is needed." } : undefined);
      return;
    }
    setSaving(true);
    setFailure(null);
    try {
      const saved = await onSaveAssets(assets.map((asset) => ({ file: asset.file, role: asset.role })), upload.folder || "assets/uploads");
      const lines = saved.map((entry) => `  - ${entry.path} (${ROLES.find((role) => role.id === entry.role)?.label ?? entry.role})`);
      onSubmit(item, { [upload.id]: `${saved.length} file${saved.length === 1 ? "" : "s"} saved in the project:\n${lines.join("\n")}` });
    } catch (error) {
      setFailure(String(error));
      setSaving(false);
    }
  };

  const onInputKey = (event: KeyboardEvent<HTMLInputElement>, questionId: string) => {
    if (event.key === "Enter" && answered(questionId) && !last) {
      event.preventDefault();
      setStep(index + 1);
    }
  };

  return (
    <section className="grill" aria-label={tr("Agent questions", "Pertanyaan dari agen")}>
      <header className="grill-head">
        <span>
          {tr(`Question ${index + 1} of ${total}`, `Pertanyaan ${index + 1} dari ${total}`)}
        </span>
        <span className="grill-dots" aria-hidden="true">
          {item.questions.map((question, position) => (
            <span
              key={question.id}
              data-state={position === index ? "current" : answered(question.id) ? "done" : "open"}
            />
          ))}
        </span>
        <button type="button" className="btn ghost" onClick={() => onSkip(item.id)}>
          {tr("Skip", "Lewati")}
        </button>
      </header>

      <div className="grill-viewport">
        <div
          className="grill-track"
          style={{ width: `${total * 100}%`, transform: `translateX(-${(index * 100) / total}%)` }}
        >
          {item.questions.map((question, position) => {
            const value = answerOf(question.id);
            const labels = question.options.map((option) => option.label);
            const custom = value !== "" && !labels.includes(value) ? value : "";
            const isFilename =
              question.id === "filename" ||
              question.options.some((option) => option.label.toLowerCase().endsWith(".html"));
            const targetFile = value.trim() || question.options[0]?.label || "index.html";
            return (
              <div
                key={question.id}
                className="grill-step"
                aria-hidden={position !== index}
                style={{ width: `${100 / total}%` }}
              >
                <p className="grill-q">{question.question}</p>
                {isFilename && (
                  <p className="grill-file-hint">
                    {tr("Will be created at:", "Akan dibuat pada:")} <code>{targetFile}</code>
                  </p>
                )}
                {question.kind === "upload" ? (
                  <div className="grill-assets">
                    <label
                      className={dragging ? "grill-drop over" : "grill-drop"}
                      onDragOver={(event) => {
                        event.preventDefault();
                        setDragging(true);
                      }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={dropFiles}
                    >
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(event) => {
                          addFiles(event.target.files);
                          event.target.value = "";
                        }}
                      />
                      <Icon name="image" size={18} />
                      <span>{tr("Drop photos here, or click to choose", "Taruh foto di sini, atau klik untuk memilih")}</span>
                      <small>{tr("Real photos, a logo or placeholders. Leave empty to use placeholders.", "Foto asli, logo, atau placeholder. Kosongkan untuk memakai placeholder.")}</small>
                    </label>
                    {assets.length > 0 && (
                      <ul className="grill-files">
                        {assets.map((asset) => (
                          <li key={asset.id}>
                            <img src={asset.url} alt="" />
                            <span className="grill-file-name" title={asset.file.name}>{asset.file.name}</span>
                            <select
                              aria-label={tr("What this file is for", "Fungsi berkas ini")}
                              value={asset.role}
                              onChange={(event) => setAssets((prev) => prev.map((entry) => (entry.id === asset.id ? { ...entry, role: event.target.value } : entry)))}
                            >
                              {ROLES.map((role) => (
                                <option key={role.id} value={role.id}>
                                  {role.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              aria-label={tr("Remove", "Hapus")}
                              onClick={() => {
                                URL.revokeObjectURL(asset.url);
                                setAssets((prev) => prev.filter((entry) => entry.id !== asset.id));
                              }}
                            >
                              <Icon name="x" size={12} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {failure && <p className="grill-error">{failure}</p>}
                  </div>
                ) : (
                  <>
                  <div className="grill-options" role="group" aria-label={question.question}>
                    {question.options.map((option) => (
                      <button
                        key={option.label}
                        type="button"
                        className="grill-option"
                        aria-pressed={value === option.label}
                        onClick={() => {
                          onAnswer(item.id, question.id, option.label);
                          // Picking an option goes on to the next question (after a beat, so the pick is seen); the last one waits for Submit.
                          if (position < total - 1) {
                            window.clearTimeout(advance.current);
                            advance.current = window.setTimeout(() => setStep((now) => (now === position ? position + 1 : now)), 200);
                          }
                        }}
                      >
                        <span>{option.label}</span>
                        {option.description && <small>{option.description}</small>}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    className="grill-custom"
                    aria-label={
                      isFilename
                        ? tr("Custom HTML filename", "Nama file HTML lain")
                        : tr("Custom answer", "Jawaban sendiri")
                    }
                    placeholder={
                      isFilename
                        ? tr(
                            "Or type another .html filename (e.g. promo.html)...",
                            "Atau tulis nama file .html lain (mis. promo.html)...",
                          )
                        : tr("Or type your own answer...", "Atau tulis jawaban sendiri...")
                    }
                    value={custom}
                    onChange={(event) => onAnswer(item.id, question.id, event.target.value)}
                    onKeyDown={(event) => onInputKey(event, question.id)}
                  />
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <footer className="grill-foot">
        <button type="button" className="btn ghost" disabled={index === 0} onClick={() => setStep(index - 1)}>
          {tr("Back", "Kembali")}
        </button>
        {last ? (
          <button type="button" className="btn primary" disabled={!complete || saving} onClick={() => void submit()}>
            {saving ? tr("Saving…", "Menyimpan…") : tr("Submit", "Kirim")}
          </button>
        ) : (
          <button
            type="button"
            className="btn primary"
            disabled={!answered(current.id)}
            onClick={() => setStep(index + 1)}
          >
            {tr("Next", "Berikutnya")}
          </button>
        )}
      </footer>
    </section>
  );
}
