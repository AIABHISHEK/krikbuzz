import { useCallback, useRef, useState } from "react";
import { ApiError, apiFetch, NETWORK_ERROR_MESSAGE } from "../api/client";
import type { AskResponse } from "../api/types";

/** Answers kept on screen, newest first. */
export const MAX_ANSWERS = 5;

/** `spoken`: asked by voice, so the answer is read aloud too. */
type EntryBase = { id: number; question: string; spoken: boolean };
export type AskEntry =
  | (EntryBase & { status: "pending" })
  | (EntryBase & { status: "done"; result: AskResponse })
  | (EntryBase & { status: "failed"; message: string });

export type AskError = { kind: "rate"; message: string; until: number } | { kind: "other"; message: string };

/** Ask the match: one question at a time, the last few answers kept, newest first. */
export function useAsk(matchId: string, now: () => number = Date.now) {
  const [entries, setEntries] = useState<AskEntry[]>([]);
  const [error, setError] = useState<AskError | null>(null);
  const nextId = useRef(1);
  const pending = entries.some((e) => e.status === "pending");

  const ask = useCallback(
    async (question: string, { spoken = false }: { spoken?: boolean } = {}): Promise<boolean> => {
      const id = nextId.current++;
      setError(null);
      setEntries((list) => [{ id, question, spoken, status: "pending" as const }, ...list].slice(0, MAX_ANSWERS));
      const settle = (entry: AskEntry | null) =>
        setEntries((list) => (entry ? list.map((e) => (e.id === id ? entry : e)) : list.filter((e) => e.id !== id)));
      try {
        const result = await apiFetch<AskResponse>(`/api/matches/${encodeURIComponent(matchId)}/ask`, { body: { question } });
        settle({ id, question, spoken, status: "done", result });
        return true;
      } catch (err) {
        const e = err instanceof ApiError ? err : new ApiError(0, NETWORK_ERROR_MESSAGE);
        if (e.status === 429) {
          // Not an answer: drop the card and say when the fan can ask again.
          settle(null);
          const seconds = Number((e.body as { retryAfter?: unknown } | null)?.retryAfter) || 10;
          setError({ kind: "rate", message: e.message, until: now() + seconds * 1000 });
          return false;
        }
        if (e.status === 400) {
          settle(null);
          setError({ kind: "other", message: e.fieldMessage("question") ?? e.message });
          return false;
        }
        settle({ id, question, spoken, status: "failed", message: e.message });
        return false;
      }
    },
    [matchId, now],
  );

  return { entries, ask, pending, error, clearError: () => setError(null) };
}
