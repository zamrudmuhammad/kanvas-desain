import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLang } from "../i18n";
import type { QuestionsItem } from "./model";

interface QuestionDockProps {
  item: QuestionsItem;
  onAnswer: (itemId: string, questionId: string, value: string) => void;
  onSubmit: (item: QuestionsItem) => void;
  onSkip: (itemId: string) => void;
}

/**
 * The agent's questions, one per step, docked above the composer. Next slides to the following
 * question. The last step submits every answer as one message.
 */
export function QuestionDock({ item, onAnswer, onSubmit, onSkip }: QuestionDockProps) {
  const { tr } = useLang();
  const [step, setStep] = useState(0);
  const advance = useRef(0);
  useEffect(() => () => window.clearTimeout(advance.current), []);
  const total = item.questions.length;
  if (total === 0) return null;

  const index = Math.min(step, total - 1);
  const last = index === total - 1;
  const answerOf = (questionId: string) => item.answers[questionId] ?? "";
  const answered = (questionId: string) => answerOf(questionId).trim() !== "";
  const complete = item.questions.every((question) => answered(question.id));
  const current = item.questions[index];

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
          <button type="button" className="btn primary" disabled={!complete} onClick={() => onSubmit(item)}>
            {tr("Submit", "Kirim")}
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
