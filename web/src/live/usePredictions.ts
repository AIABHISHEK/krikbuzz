import type { Bucket } from "@scoring";
import { useCallback, useEffect, useState } from "react";
import { ApiError, apiFetch, NETWORK_ERROR_MESSAGE } from "../api/client";
import type { MyPredictionsResponse, Prediction } from "../api/types";
import { overKey, type OverRef } from "./predictions";

/**
 * The signed-in fan's predictions for the game on screen, and a way to make one.
 * Loaded once per game; results are worked out from the live balls, so there is no
 * request per over.
 */
export function usePredictions(matchId: string, gameNo: number | null, signedIn: boolean) {
  const [mine, setMine] = useState<ReadonlyMap<string, Prediction>>(new Map());
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);

  const add = useCallback((p: Prediction) => {
    setMine((m) => new Map(m).set(overKey({ gameNo: p.gameNo, innings: p.innings, over: p.over }), p));
  }, []);

  useEffect(() => {
    if (!signedIn || gameNo === null) return;
    const controller = new AbortController();
    apiFetch<MyPredictionsResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me?game=${gameNo}`,
      { signal: controller.signal },
    )
      .then(({ predictions }) => predictions.forEach(add))
      // Not fatal: the fan can still predict, and a 409 returns any existing pick.
      .catch(() => {});
    return () => controller.abort();
  }, [matchId, gameNo, signedIn, add]);

  const predict = useCallback(
    async (over: OverRef, bucket: Bucket) => {
      const key = overKey(over);
      setSubmitting(key);
      setError(null);
      try {
        const { prediction } = await apiFetch<{ prediction: Prediction }>(
          `/api/matches/${encodeURIComponent(matchId)}/predictions`,
          { body: { innings: over.innings, over: over.over, bucket } },
        );
        add(prediction);
      } catch (err) {
        const existing = err instanceof ApiError && err.status === 409 ? (err.body as { prediction?: Prediction })?.prediction : undefined;
        if (existing) add(existing);
        else setError({ key, message: err instanceof ApiError ? err.message : NETWORK_ERROR_MESSAGE });
      } finally {
        setSubmitting(null);
      }
    },
    [matchId, add],
  );

  return {
    /** Signed out: nothing, even if a previous fan's picks were loaded in this tab. */
    mine: signedIn ? mine : (new Map() as ReadonlyMap<string, Prediction>),
    predict,
    submitting,
    error,
  };
}
