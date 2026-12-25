import { useEffect, useRef, useState } from "react";
import { ApiError, apiFetch, NETWORK_ERROR_MESSAGE } from "../api/client";
import type { LeaderboardResponse } from "../api/types";

/** The server keeps a board for 2 s; waiting a little longer means the read after an over is fresh. */
export const REFRESH_AFTER_OVER_MS = 2500;

/**
 * A game's leaderboard while `active` (its tab is open). Reloaded shortly after each over
 * ends (`overKey` changes), so there is no extra WebSocket message for it.
 */
export function useLeaderboard(
  matchId: string,
  gameNo: number | null,
  { active, overKey, refreshDelayMs = REFRESH_AFTER_OVER_MS }: { active: boolean; overKey: string; refreshDelayMs?: number },
) {
  const [result, setResult] = useState<{ key: string; data: LeaderboardResponse | null; error: ApiError | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${gameNo}#${attempt}`;

  // First load, Retry, and a new game: right away.
  useEffect(() => {
    if (!active || gameNo === null) return;
    const controller = new AbortController();
    load(matchId, gameNo, controller.signal).then((r) => r && setResult({ key, ...r }));
    return () => controller.abort();
  }, [matchId, gameNo, active, key]);

  // After an over ends: a moment later, keeping the current board on screen meanwhile.
  const seenOver = useRef(overKey);
  useEffect(() => {
    if (seenOver.current === overKey) return;
    seenOver.current = overKey;
    if (!active || gameNo === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      load(matchId, gameNo, controller.signal).then((r) => r?.data && setResult({ key, ...r }));
    }, refreshDelayMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [overKey, active, gameNo, matchId, key, refreshDelayMs]);

  const current = result?.key === key ? result : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    loading: active && current === null,
    reload: () => setAttempt((n) => n + 1),
  };
}

async function load(matchId: string, gameNo: number, signal: AbortSignal) {
  try {
    const data = await apiFetch<LeaderboardResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard?game=${gameNo}`,
      { signal },
    );
    return { data, error: null };
  } catch (err) {
    if (signal.aborted) return null;
    return { data: null, error: err instanceof ApiError ? err : new ApiError(0, NETWORK_ERROR_MESSAGE) };
  }
}
