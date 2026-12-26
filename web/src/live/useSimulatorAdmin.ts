import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiFetch, NETWORK_ERROR_MESSAGE } from "../api/client";
import type { SimulatorCommand, SimulatorStatus } from "../api/types";

/** How often the admin page refreshes the simulator's status (score, overs, pause). */
export const STATUS_POLL_MS = 3000;

const toApiError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, NETWORK_ERROR_MESSAGE));

/** The simulator's status for an admin, refreshed every few seconds, and the commands to change it. */
export function useSimulatorAdmin(matchId: string, pollMs = STATUS_POLL_MS) {
  const path = `/api/matches/${encodeURIComponent(matchId)}/simulate`;
  const [status, setStatus] = useState<SimulatorStatus | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState<SimulatorCommand["action"] | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // A poll that started before a command must not overwrite the command's newer status.
  const version = useRef(0);

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let disposed = false;
    const load = () => {
      const started = version.current;
      apiFetch<SimulatorStatus>(path)
        .then((next) => {
          if (disposed || version.current !== started) return;
          setStatus(next);
          setLoadError(null);
        })
        .catch((err: unknown) => {
          if (!disposed && version.current === started) setLoadError(toApiError(err));
        });
    };
    load();
    const timer = setInterval(load, pollMs);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [path, pollMs, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  const send = useCallback(
    async (command: SimulatorCommand) => {
      version.current += 1;
      setBusy(command.action);
      setActionError(null);
      try {
        setStatus(await apiFetch<SimulatorStatus>(path, { method: "POST", body: command }));
        setLoadError(null);
      } catch (err) {
        setActionError(toApiError(err).message);
      } finally {
        version.current += 1;
        setBusy(null);
      }
    },
    [path],
  );

  return { status, loadError, reload, busy, actionError, send };
}
