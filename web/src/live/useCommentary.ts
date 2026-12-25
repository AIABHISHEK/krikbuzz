import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../api/client";
import type { CommentaryMessage, CommentaryResponse } from "../api/types";

/** Lines kept in memory; a long session drops the oldest balls' lines. */
export const MAX_COMMENTARY_LINES = 1000;

function withLines(prev: ReadonlyMap<number, string>, incoming: readonly CommentaryMessage[]) {
  const fresh = incoming.filter((m) => prev.get(m.seq) !== m.text);
  if (fresh.length === 0) return prev;
  const next = new Map(prev);
  for (const m of fresh) next.set(m.seq, m.text);
  if (next.size <= MAX_COMMENTARY_LINES) return next;
  const keep = [...next.keys()].sort((a, b) => a - b).slice(-MAX_COMMENTARY_LINES);
  return new Map(keep.map((seq) => [seq, next.get(seq)!]));
}

/**
 * One commentary line per ball, by seq. The game's lines load from REST when the game
 * is known, live lines come from the socket (`receive`), and `catchUp` reloads the game
 * after a reconnect. A line can arrive after its ball, or not at all if loading fails:
 * the feed still shows every ball, just without the line.
 */
export function useCommentary(matchId: string, gameNo: number | null) {
  const [lines, setLines] = useState<ReadonlyMap<number, string>>(() => new Map());
  const [loadKey, setLoadKey] = useState(0);

  const receive = useCallback((message: CommentaryMessage) => setLines((prev) => withLines(prev, [message])), []);
  const catchUp = useCallback(() => setLoadKey((n) => n + 1), []);

  useEffect(() => {
    if (gameNo === null) return;
    const controller = new AbortController();
    (async () => {
      let since = 0;
      for (;;) {
        const page = await apiFetch<CommentaryResponse>(
          `/api/matches/${encodeURIComponent(matchId)}/commentary?game=${gameNo}&since=${since}`,
          { signal: controller.signal },
        );
        setLines((prev) => withLines(prev, page.commentary));
        if (!page.hasMore || page.commentary.length === 0) break;
        since = page.commentary.at(-1)!.seq;
      }
    })().catch(() => {
      // Commentary is extra: the feed works without it, and the next reconnect tries again.
    });
    return () => controller.abort();
  }, [matchId, gameNo, loadKey]);

  return { lines, receive, catchUp };
}
