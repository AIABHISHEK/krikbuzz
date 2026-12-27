import { useEffect, useRef, useState, type FormEvent } from "react";
import { useCountdown } from "../../hooks/useCountdown";
import { sourceLine, SUGGESTED_QUESTIONS } from "../../live/ask";
import { speak, useVoiceInput, voiceErrorText } from "../../live/speech";
import type { AskEntry, useAsk } from "../../live/useAsk";

const MAX_LENGTH = 200;

function Answer({ entry }: { entry: AskEntry }) {
  const refused = entry.status === "failed" || (entry.status === "done" && entry.result.refused);
  return (
    <li className={refused ? "kb-answer kb-answer--refused" : "kb-answer"}>
      <p className="kb-answer__question">{entry.question}</p>
      {entry.status === "pending" && (
        <div role="status" aria-busy="true">
          <span className="kb-sr-only">Looking it up</span>
          <span className="kb-skeleton" style={{ width: "80%" }} />
        </div>
      )}
      {entry.status === "failed" && <p>{entry.message}</p>}
      {entry.status === "done" && (
        <>
          <p>{entry.result.answer}</p>
          {!entry.result.refused && <p className="kb-answer__source">{sourceLine(entry.result)}</p>}
        </>
      )}
    </li>
  );
}

/** Ask the match: a question box, suggestions, and the last few answers (design system: AskMatch). */
export function AskPanel({ ask, now = Date.now }: { ask: ReturnType<typeof useAsk>; now?: () => number }) {
  const [question, setQuestion] = useState("");
  const { error } = ask;
  const waitSeconds = useCountdown(error?.kind === "rate" ? error.until : null, now);
  const rateLimited = error?.kind === "rate" && waitSeconds > 0;
  const busy = ask.pending || rateLimited;

  async function submit(text: string, spoken = false) {
    if (!text.trim() || busy) return;
    if (await ask.ask(text.trim(), { spoken })) setQuestion("");
  }

  // Voice: what the fan says goes in the box and is asked; its answer is read aloud.
  const voice = useVoiceInput((text) => {
    setQuestion(text);
    void submit(text, true);
  });
  // Answers already settled when the panel opens are not read again.
  const readAloud = useRef(new Set(ask.entries.filter((e) => e.status !== "pending").map((e) => e.id)));
  useEffect(() => {
    for (const entry of ask.entries) {
      if (!entry.spoken || entry.status === "pending" || readAloud.current.has(entry.id)) continue;
      readAloud.current.add(entry.id);
      speak(entry.status === "done" ? entry.result.answer : entry.message);
    }
  }, [ask.entries]);
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void submit(question);
  }

  const errorText =
    error?.kind === "rate"
      ? waitSeconds > 0
        ? `${error.message} Try again in ${waitSeconds} ${waitSeconds === 1 ? "second" : "seconds"}.`
        : null
      : (error?.message ?? (voice.error ? voiceErrorText(voice.error) : null));

  return (
    <section className="kb-ask" aria-labelledby="ask-heading">
      <h2 className="kb-heading" id="ask-heading">
        Ask the match
      </h2>
      <form className="kb-ask__form" onSubmit={onSubmit}>
        {errorText && (
          <p className="kb-composer__error" role="alert">
            {errorText}
          </p>
        )}
        <div className="kb-composer__row">
          <label className="kb-sr-only" htmlFor="ask-input">
            Question
          </label>
          <input
            className="kb-field__input"
            id="ask-input"
            type="text"
            maxLength={MAX_LENGTH}
            placeholder="Who is the top scorer?"
            autoComplete="off"
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (error && error.kind !== "rate") ask.clearError();
              voice.clearError();
            }}
          />
          {voice.supported && (
            <button
              className="kb-button kb-button--secondary"
              type="button"
              disabled={busy && !voice.listening}
              onClick={voice.listening ? voice.stop : voice.start}
            >
              {voice.listening ? "Stop" : "Speak"}
            </button>
          )}
          <button className="kb-button kb-button--primary" type="submit" disabled={busy || !question.trim()}>
            Ask
          </button>
        </div>
      </form>
      {voice.listening && (
        <p className="kb-ask__listening" role="status">
          Listening. Ask your question.
        </p>
      )}
      <div className="kb-ask__suggestions" role="group" aria-label="Suggested questions">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button key={q} className="kb-suggestion" type="button" disabled={busy} onClick={() => void submit(q)}>
            {q}
          </button>
        ))}
      </div>
      <ol className="kb-ask__answers" aria-live="polite" aria-label="Answers">
        {ask.entries.map((entry) => (
          <Answer key={entry.id} entry={entry} />
        ))}
      </ol>
      {ask.entries.length === 0 && (
        <p className="kb-empty__text">Answers come only from this game's scorecard. Ask about runs, wickets, overs or players.</p>
      )}
    </section>
  );
}
