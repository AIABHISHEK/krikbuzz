import { useCallback, useEffect, useState } from "react";
import { ApiError, apiFetch, NETWORK_ERROR_MESSAGE } from "../api/client";

interface Result<T> {
  /** Which request this result belongs to: `${path}#${attempt}`. */
  key: string | null;
  path: string | null;
  data: T | null;
  error: ApiError | null;
}

/**
 * GETs `path` on mount, whenever it changes and on reload(). Keeps the last good data
 * for the same path while reloading or after an error, so a failed retry never blanks
 * the screen. `loading` is true until the current request settles.
 */
export function useFetch<T>(path: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result<T>>({ key: null, path: null, data: null, error: null });
  const key = `${path}#${attempt}`;

  useEffect(() => {
    const controller = new AbortController();
    apiFetch<T>(path, { signal: controller.signal })
      .then((data) => setResult({ key, path, data, error: null }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const error = err instanceof ApiError ? err : new ApiError(0, NETWORK_ERROR_MESSAGE);
        setResult((prev) => ({ key, path, data: prev.path === path ? prev.data : null, error }));
      });
    return () => controller.abort();
  }, [key, path]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const loading = result.key !== key;
  return {
    data: result.path === path ? result.data : null,
    error: loading ? null : result.error,
    loading,
    reload,
  };
}
