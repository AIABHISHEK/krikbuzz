import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiFetch, NETWORK_ERROR_MESSAGE } from "../api/client";
import type { ChatMessage } from "../api/types";

/** Messages kept on screen; older ones drop off the top. */
export const MAX_CHAT_MESSAGES = 200;

export type SendError =
  | { kind: "rate"; message: string; until: number }
  | { kind: "blocked"; message: string }
  | { kind: "other"; message: string };

/** Union by id, oldest first, the newest MAX_CHAT_MESSAGES. */
function merge(a: readonly ChatMessage[], b: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map<number, ChatMessage>();
  for (const m of a) byId.set(m.id, m);
  for (const m of b) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) => x.id - y.id).slice(-MAX_CHAT_MESSAGES);
}

/**
 * Fan chat for one match. History loads when the chat is first shown (`active`);
 * live messages from the socket are kept meanwhile. After a reconnect, `catchUp`
 * reads what was missed with `?after=<last id>`.
 */
export function useChat(matchId: string, active: boolean, now: () => number = Date.now) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState<"no" | "yes" | "failed">("no");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<SendError | null>(null);
  const lastId = useRef(0);
  useEffect(() => {
    lastId.current = messages.at(-1)?.id ?? 0;
  }, [messages]);

  const add = useCallback((incoming: readonly ChatMessage[]) => {
    if (incoming.length) setMessages((m) => merge(m, incoming));
  }, []);

  // Loads while "no": first time the chat is shown, and again after Retry.
  useEffect(() => {
    if (!active || loaded !== "no") return;
    const controller = new AbortController();
    apiFetch<{ messages: ChatMessage[] }>(`/api/matches/${encodeURIComponent(matchId)}/chat`, { signal: controller.signal })
      .then(({ messages: history }) => {
        add(history);
        setLoaded("yes");
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded("failed");
      });
    return () => controller.abort();
  }, [matchId, active, loaded, add]);

  const catchUp = useCallback(async () => {
    if (lastId.current === 0) return;
    try {
      for (let page = 0; page < 4; page++) {
        const { messages: missed } = await apiFetch<{ messages: ChatMessage[] }>(
          `/api/matches/${encodeURIComponent(matchId)}/chat?after=${lastId.current}`,
        );
        add(missed);
        lastId.current = missed.at(-1)?.id ?? lastId.current;
        if (missed.length < 50) break;
      }
    } catch {
      // The next reconnect tries again.
    }
  }, [matchId, add]);

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      setSending(true);
      setSendError(null);
      try {
        const { message } = await apiFetch<{ message: ChatMessage }>(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
          body: { text },
        });
        add([message]);
        return true;
      } catch (err) {
        const e = err instanceof ApiError ? err : new ApiError(0, NETWORK_ERROR_MESSAGE);
        if (e.status === 429) {
          const seconds = Number((e.body as { retryAfter?: unknown } | null)?.retryAfter) || 10;
          setSendError({ kind: "rate", message: e.message, until: now() + seconds * 1000 });
        } else if (e.status === 422) {
          setSendError({ kind: "blocked", message: e.message });
        } else {
          setSendError({ kind: "other", message: e.fieldMessage("text") ?? e.message });
        }
        return false;
      } finally {
        setSending(false);
      }
    },
    [matchId, add, now],
  );

  return {
    messages,
    loading: active && loaded === "no",
    loadFailed: loaded === "failed",
    retryLoad: () => setLoaded("no"),
    receive: useCallback((m: ChatMessage) => add([m]), [add]),
    catchUp,
    send,
    sending,
    sendError,
    clearError: () => setSendError(null),
  };
}
