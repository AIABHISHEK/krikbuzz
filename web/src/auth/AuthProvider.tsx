import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, apiFetch } from "../api/client";
import type { AuthResponse, User } from "../api/types";
import { AuthContext, type AuthState, type AuthValue } from "./context";
import { turnOffAllAlerts } from "../live/push";
import { clearToken, getToken, setToken } from "./tokenStorage";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => (getToken() ? { status: "loading" } : { status: "signedOut" }));

  // On load, check a saved token with the server: it may have expired or the user may be gone.
  useEffect(() => {
    const checked = getToken();
    if (!checked) return;
    const controller = new AbortController();
    // The token can change while this check is in flight (a login here, a logout in
    // another tab). Then its answer is stale: it must not undo a newer login, and it must
    // not leave the app stuck in "loading" either.
    const settle = (next: AuthState) => {
      const current = getToken() === checked;
      setState((s) => (s.status !== "loading" ? s : current ? next : { status: "signedOut" }));
    };
    apiFetch<{ user: User }>("/api/auth/me", { signal: controller.signal })
      .then(({ user }) => settle({ status: "signedIn", user }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        // Only a 401 proves the token is bad. If the server is unreachable, keep the token
        // so the fan is signed in again on the next load.
        if (err instanceof ApiError && err.status === 401 && getToken() === checked) clearToken();
        settle({ status: "signedOut" });
      });
    return () => controller.abort();
  }, []);

  const signIn = useCallback(({ token, user }: AuthResponse) => {
    setToken(token);
    setState({ status: "signedIn", user });
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      signIn(await apiFetch<AuthResponse>("/api/auth/login", { body: { email, password } }));
    },
    [signIn],
  );

  const signup = useCallback(
    async (input: { name: string; email: string; password: string }) => {
      signIn(await apiFetch<AuthResponse>("/api/auth/signup", { body: input }));
    },
    [signIn],
  );

  const logout = useCallback(() => {
    const token = getToken();
    clearToken();
    setState({ status: "signedOut" });
    // Wicket alerts on this browser belong to the fan logging out.
    if (token) void turnOffAllAlerts(token);
  }, []);

  const value = useMemo<AuthValue>(() => ({ state, login, signup, logout }), [state, login, signup, logout]);
  return <AuthContext value={value}>{children}</AuthContext>;
}
