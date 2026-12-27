import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../api/client";
import type { SummariesResponse, SummaryMessage } from "../api/types";

export type Summaries = ReadonlyMap<1 | 2, SummaryMessage>;

export const summaryTitle = (innings: 1 | 2) => (innings === 1 ? "Innings break" : "Result");

function withSummaries(prev: { game: number | null; byInnings: Summaries }, game: number, incoming: readonly SummaryMessage[]) {
  const mine = incoming.filter((s) => s.game === game);
  // A new game starts empty; the same summary arriving twice changes nothing.
  const base = prev.game === game ? prev.byInnings : new Map<1 | 2, SummaryMessage>();
  if (prev.game === game && mine.every((s) => prev.byInnings.get(s.innings)?.createdAt === s.createdAt)) return prev;
  const next = new Map(base);
  for (const s of mine) next.set(s.innings, s);
  return { game, byInnings: next };
}

/**
 * The current game's innings summaries, by innings. Loaded from REST when the game is
 * known, live ones come from the socket (`receive`), and `catchUp` reloads after a
 * reconnect. Summaries are extra: if loading fails, the match screen works without them.
 */
export function useSummaries(matchId: string, gameNo: number | null) {
  const [state, setState] = useState<{ game: number | null; byInnings: Summaries }>({ game: null, byInnings: new Map() });
  const [loadKey, setLoadKey] = useState(0);

  const receive = useCallback(
    (message: SummaryMessage) => {
      if (gameNo !== null) setState((prev) => withSummaries(prev, gameNo, [message]));
    },
    [gameNo],
  );
  const catchUp = useCallback(() => setLoadKey((n) => n + 1), []);

  useEffect(() => {
    if (gameNo === null) return;
    const controller = new AbortController();
    apiFetch<SummariesResponse>(`/api/matches/${encodeURIComponent(matchId)}/summaries?game=${gameNo}`, {
      signal: controller.signal,
    })
      .then((page) => setState((prev) => withSummaries(prev, gameNo, page.summaries)))
      .catch(() => {
        // The next reconnect tries again.
      });
    return () => controller.abort();
  }, [matchId, gameNo, loadKey]);

  const summaries: Summaries = state.game === gameNo ? state.byInnings : new Map();
  return { summaries, receive, catchUp };
}
