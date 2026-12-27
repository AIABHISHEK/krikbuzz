import { useCallback, useEffect, useRef, useState } from "react";

/** The parts of the Web Speech API used here (TypeScript's DOM types don't include it). */
interface Recognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}
type RecognitionClass = new () => Recognition;

/** Chrome, Edge and Safari have speech recognition (Chrome's is prefixed); Firefox does not. */
export function recognitionClass(): RecognitionClass | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type VoiceError = "denied" | "no-speech" | "failed";

const ERROR_TEXT: Record<VoiceError, string> = {
  denied: "Microphone blocked. Allow it in your browser settings to ask by voice.",
  "no-speech": "Didn't catch that. Tap Speak and ask again.",
  failed: "Voice input stopped. Try again, or type your question.",
};
export const voiceErrorText = (error: VoiceError) => ERROR_TEXT[error];

/**
 * One spoken question: start() listens until the fan stops talking, then calls onText
 * with what was said. Nothing is recorded or sent by the app; the browser does the
 * recognition (Chrome sends the audio to Google for it).
 */
export function useVoiceInput(onText: (text: string) => void) {
  const Recognizer = recognitionClass();
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<VoiceError | null>(null);
  const current = useRef<Recognition | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  });
  useEffect(() => () => current.current?.abort(), []);

  const stop = useCallback(() => {
    current.current?.abort();
    current.current = null;
    setListening(false);
  }, []);

  const start = useCallback(() => {
    if (!Recognizer || current.current) return;
    const r = new Recognizer();
    r.lang = navigator.language || "en-IN";
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.continuous = false;
    let heard = false;
    r.onresult = (event) => {
      const result = event.results[event.results.length - 1];
      const text = result?.[0]?.transcript.trim() ?? "";
      if (result?.isFinal && text) {
        heard = true;
        onTextRef.current(text);
      }
    };
    r.onerror = (event) => {
      setError(event.error === "not-allowed" || event.error === "service-not-allowed" ? "denied" : event.error === "no-speech" ? "no-speech" : event.error === "aborted" ? null : "failed");
      heard = true;
    };
    r.onend = () => {
      if (current.current !== r) return;
      current.current = null;
      setListening(false);
      if (!heard) setError("no-speech");
    };
    current.current = r;
    setError(null);
    setListening(true);
    r.start();
  }, [Recognizer]);

  return { supported: Recognizer !== null, listening, error, start, stop, clearError: () => setError(null) };
}

/** Reads an answer aloud, when the browser can. A new answer cuts off the one before. */
export function speak(text: string) {
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  if (!synth || typeof SpeechSynthesisUtterance === "undefined") return;
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = navigator.language || "en-IN";
  synth.speak(utterance);
}
