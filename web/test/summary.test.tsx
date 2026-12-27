import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BallMessage, SummaryMessage } from "../src/api/types";
import { demoMatch, mockApi, renderApp } from "./helpers";
import { FakeWebSocket, makeBalls } from "./live-helpers";

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

// 5 overs of singles: Coastal Cyclones 30/0, then Highland Hawks start the chase.
const firstInnings = makeBalls(Array(30).fill(1), { game: 3 });
const chaseStart = makeBalls([4, 1], { game: 3, innings: 2, team: "Highland Hawks", startSeq: 31 });

const summary = (innings: 1 | 2, game = 3): SummaryMessage => ({
  type: "summary",
  matchId: "demo",
  game,
  innings,
  summary: innings === 1 ? "Coastal Cyclones made 30/0 in 5 overs. Highland Hawks need 31 to win." : "Highland Hawks won by 10 wickets.",
  highlights: [`Highlight ${innings}a.`, `Highlight ${innings}b.`, `Highlight ${innings}c.`],
  source: "ai",
  createdAt: "2026-12-26T12:00:00.000Z",
});

function routes(balls: BallMessage[], stored: SummaryMessage[] = []) {
  const summariesCalls = { n: 0 };
  mockApi({
    "GET /api/auth/me": () => ({ status: 401, body: { error: "Unauthorized" } }),
    "GET /api/matches/demo/scorecard": () => ({
      body: { match: demoMatch, gameNo: 3, scorecard: { oversPerInnings: 5, innings: [], result: null } },
    }),
    "GET /api/matches/demo/balls?game=3&since=0": () => ({ body: { balls, hasMore: false } }),
    "GET /api/matches/demo/commentary?game=3&since=0": () => ({ body: { commentary: [], hasMore: false } }),
    "GET /api/matches/demo/summaries?game=3": () => {
      summariesCalls.n += 1;
      return { body: { game: 3, summaries: stored } };
    },
  });
  return summariesCalls;
}

const feed = () => screen.getByRole("list", { name: "Ball by ball" });

describe("Innings summaries", () => {
  it("shows the innings-break summary under the break note, above the chase", async () => {
    routes([...firstInnings, ...chaseStart], [summary(1)]);
    renderApp("/match/demo");
    const card = await screen.findByRole("region", { name: "Innings break" });
    expect(card).toHaveTextContent("Coastal Cyclones made 30/0 in 5 overs. Highland Hawks need 31 to win.");
    expect(within(card).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Highlight 1a.", "Highlight 1b.", "Highlight 1c."]);
    // Newest first: chase balls, the break note, the summary, then the 1st innings.
    const items = within(feed()).getAllByRole("listitem").filter((li) => li.parentElement === feed());
    const at = (text: RegExp) => items.findIndex((li) => text.test(li.textContent ?? ""));
    expect(at(/^Innings break: Coastal Cyclones 30\/0/)).toBe(2);
    expect(at(/Highlight 1a/)).toBe(3);
    expect(at(/^End of over 5/)).toBe(4);
  });

  it("puts a live summary at the top while nothing has been bowled after it, and screen readers hear it", async () => {
    routes(firstInnings);
    renderApp("/match/demo");
    await screen.findByRole("list", { name: "Ball by ball" });
    const ws = FakeWebSocket.latest();
    expect(new URL(ws.url).searchParams.get("summary")).toBe("1");
    act(() => ws.open());
    act(() => ws.emit(summary(1)));
    const first = within(feed()).getAllByRole("listitem")[0]!;
    expect(within(first).getByRole("region", { name: "Innings break" })).toBeInTheDocument();
    const spoken = document.querySelector("[aria-live='polite'].kb-sr-only");
    expect(spoken).toHaveTextContent("Coastal Cyclones made 30/0 in 5 overs. Highland Hawks need 31 to win. Highlight 1a.");
    // The chase begins: the card moves under the break note, and the next over note is read instead.
    act(() => ws.emit(chaseStart[0]));
    expect(within(feed()).getAllByRole("listitem")[0]).not.toHaveTextContent("Highlight 1a");
    expect(spoken).not.toHaveTextContent("Highlight 1a");
  });

  it("shows the result summary at the top, and both summaries in the scorecard", async () => {
    routes([...firstInnings, ...chaseStart], [summary(1), summary(2)]);
    renderApp("/match/demo");
    const result = await screen.findByRole("region", { name: "Result" });
    expect(within(feed()).getAllByRole("listitem")[0]).toContainElement(result);
    await userEvent.click(screen.getByRole("tab", { name: "Scorecard" }));
    expect(screen.getByRole("region", { name: "Coastal Cyclones innings summary" })).toHaveTextContent("Highlight 1b.");
    expect(screen.getByRole("region", { name: "Highland Hawks innings summary" })).toHaveTextContent("Highland Hawks won by 10 wickets.");
  });

  it("ignores a summary of another game, and reloads summaries after a reconnect", async () => {
    const calls = routes(firstInnings);
    renderApp("/match/demo");
    await screen.findByRole("list", { name: "Ball by ball" });
    await waitFor(() => expect(calls.n).toBe(1));
    const ws = FakeWebSocket.latest();
    act(() => ws.open());
    act(() => ws.emit(summary(1, 2)));
    expect(screen.queryByRole("region", { name: "Innings break" })).not.toBeInTheDocument();
    act(() => ws.serverClose());
    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(2), { timeout: 3000 });
    act(() => FakeWebSocket.latest().open());
    await waitFor(() => expect(calls.n).toBe(2));
  });

  it("works without summaries when they fail to load", async () => {
    mockApi({
      "GET /api/auth/me": () => ({ status: 401, body: { error: "Unauthorized" } }),
      "GET /api/matches/demo/scorecard": () => ({
        body: { match: demoMatch, gameNo: 3, scorecard: { oversPerInnings: 5, innings: [], result: null } },
      }),
      "GET /api/matches/demo/balls?game=3&since=0": () => ({ body: { balls: firstInnings, hasMore: false } }),
      "GET /api/matches/demo/commentary?game=3&since=0": () => ({ body: { commentary: [], hasMore: false } }),
      "GET /api/matches/demo/summaries?game=3": () => ({ status: 500, body: { error: "boom" } }),
    });
    renderApp("/match/demo");
    expect(await screen.findByRole("list", { name: "Ball by ball" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Innings break" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
