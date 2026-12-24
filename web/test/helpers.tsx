import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { vi } from "vitest";
import { App } from "../src/App";
import { AuthProvider } from "../src/auth/AuthProvider";

type Reply = { status?: number; body?: unknown };
type Handler = (init: RequestInit | undefined) => Reply | Promise<Reply>;

/** A reply the test sends later, to hold a request in flight. */
export function deferred() {
  let resolve!: (reply: Reply) => void;
  const promise = new Promise<Reply>((r) => (resolve = r));
  return { promise, resolve };
}

/**
 * Replaces fetch with fixed responses per "METHOD /path". Returns the mock so tests
 * can inspect the requests made. An unknown route fails the test loudly.
 */
export function mockApi(routes: Record<string, Handler>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const handler = routes[key];
    if (!handler) throw new Error(`Unexpected request: ${key}`);
    const { status = 200, body } = await handler(init);
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

export function renderApp(path = "/") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

export const fan = { id: "u1", email: "asha@example.com", name: "Asha", role: "fan" as const };

export const demoMatch = {
  id: "demo",
  title: "Coastal Cyclones vs Highland Hawks",
  teamA: "Coastal Cyclones",
  teamB: "Highland Hawks",
  status: "live" as const,
  oversPerInnings: 5,
  currentGame: 3,
};
