import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { vi } from "vitest";
import type { BallMessage } from "../src/api/types";
import { useLiveMatch, type LiveOptions } from "../src/live/useLiveMatch";
import { deferred, demoMatch, mockApi, renderApp } from "./helpers";
import { FakeWebSocket, makeBalls } from "./live-helpers";

const scorecardReply = (gameNo = 3) => ({ body: { match: demoMatch, gameNo, scorecard: { oversPerInnings: 5, innings: [], result: null } } });
const ballsReply = (balls: BallMessage[], hasMore = false) => ({ body: { balls, hasMore } });

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => FakeWebSocket.reset());

// Fast timings so reconnect tests run in milliseconds; random 1 means no jitter.
const fast: LiveOptions = { backoffMs: [20, 40], staleMs: 150, random: () => 1 };

describe("useLiveMatch", () => {
  it("opens the socket first (live only), then loads the current game over REST", async () => {
    const stored = makeBalls([1, 4, 0], { game: 3 });
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply(stored),
    });
    const { result } = renderHook(() => useLiveMatch("demo", fast));

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.latest().url).toBe("ws://localhost:3000/ws?matchId=demo&chat=1&commentary=1&simulator=1&summary=1");
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.scorecard?.innings[0]).toMatchObject({ runs: 5, overs: "0.3" });
  });

  it("pages through a long game", async () => {
    const balls = makeBalls([1, 1, 1], { game: 3 });
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply(balls.slice(0, 2), true),
      "GET /api/matches/demo/balls?game=3&since=2": () => ballsReply(balls.slice(2)),
    });
    const { result } = renderHook(() => useLiveMatch("demo", fast));
    await waitFor(() => expect(result.current.balls.map((b) => b.seq)).toEqual([1, 2, 3]));
  });

  it("counts a ball once when it comes from both REST and the socket", async () => {
    const stored = makeBalls([1, 2, 3], { game: 3 });
    const load = deferred();
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => load.promise,
    });
    const { result } = renderHook(() => useLiveMatch("demo", fast));
    const ws = FakeWebSocket.latest();
    act(() => ws.open());
    // Ball 3 arrives live while the REST load (which also has it) is in flight.
    await waitFor(() => expect(result.current.match).not.toBeNull());
    act(() => ws.emit(stored[2]));
    load.resolve(ballsReply(stored));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => ws.emit(stored[2]));
    expect(result.current.balls.map((b) => b.seq)).toEqual([1, 2, 3]);
    expect(result.current.scorecard?.innings[0]?.runs).toBe(6);
  });

  it("ignores messages that are not balls or not JSON", async () => {
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply([]),
    });
    const { result } = renderHook(() => useLiveMatch("demo", fast));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const ws = FakeWebSocket.latest();
    act(() => {
      ws.open();
      ws.emit({ type: "chat", text: "hi" });
      ws.onmessage?.(new MessageEvent("message", { data: "not json" }));
    });
    expect(result.current.balls).toEqual([]);
  });

  it("reconnects with since=<last seq> after a drop and catches up", async () => {
    const balls = makeBalls([1, 1, 4, 6], { game: 3 });
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply(balls.slice(0, 2)),
    });
    const { result } = renderHook(() => useLiveMatch("demo", fast));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const first = FakeWebSocket.latest();
    act(() => first.open());
    expect(result.current.connection).toBe("open");

    act(() => first.serverClose());
    expect(result.current.connection).toBe("reconnecting");
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    const second = FakeWebSocket.latest();
    expect(second.since).toBe("2");

    // The server replays what was missed.
    act(() => {
      second.open();
      second.emit(balls[2]);
      second.emit(balls[3]);
    });
    expect(result.current.connection).toBe("open");
    expect(result.current.scorecard?.innings[0]?.runs).toBe(12);
  });

  it("waits longer after each failed attempt", async () => {
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply([]),
    });
    const { result } = renderHook(() => useLiveMatch("demo", fast));
    await waitFor(() => expect(result.current.loading).toBe(false));
    vi.useFakeTimers();
    try {
      act(() => FakeWebSocket.latest().serverClose());
      act(() => vi.advanceTimersByTime(19));
      expect(FakeWebSocket.instances).toHaveLength(1);
      act(() => vi.advanceTimersByTime(1));
      expect(FakeWebSocket.instances).toHaveLength(2);

      act(() => FakeWebSocket.latest().serverClose()); // failed without opening
      act(() => vi.advanceTimersByTime(39));
      expect(FakeWebSocket.instances).toHaveLength(2);
      act(() => vi.advanceTimersByTime(1));
      expect(FakeWebSocket.instances).toHaveLength(3);
      // After the game was loaded with no balls yet, reconnect replays from the start.
      expect(FakeWebSocket.latest().since).toBe("0");
    } finally {
      vi.useRealTimers();
    }
  });

  it("jitters each wait to between half and all of it", async () => {
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply([]),
    });
    const { result } = renderHook(() => useLiveMatch("demo", { ...fast, backoffMs: [1000], random: () => 0 }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    vi.useFakeTimers();
    try {
      act(() => FakeWebSocket.latest().serverClose());
      act(() => vi.advanceTimersByTime(499));
      expect(FakeWebSocket.instances).toHaveLength(1);
      act(() => vi.advanceTimersByTime(1));
      expect(FakeWebSocket.instances).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reconnects at once when the browser comes back online", async () => {
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply([]),
    });
    const { result } = renderHook(() => useLiveMatch("demo", { ...fast, backoffMs: [60000] }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => FakeWebSocket.latest().serverClose());
    expect(FakeWebSocket.instances).toHaveLength(1);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("keeps a quiet socket open while an admin has paused the game", async () => {
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply(makeBalls([1], { game: 3 })),
    });
    const { result } = renderHook(() => useLiveMatch("demo", fast));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const ws = FakeWebSocket.latest();
    act(() => ws.open());
    const resumesAt = "2026-12-26T10:05:00.000Z";
    act(() => ws.emit({ type: "simulator", matchId: "demo", paused: true, resumesAt, intervalMs: 2000 }));
    expect(result.current.pause).toEqual({ resumesAt });
    await new Promise((resolve) => setTimeout(resolve, 400)); // well past staleMs
    expect(FakeWebSocket.instances).toHaveLength(1);

    act(() => ws.emit({ type: "simulator", matchId: "demo", paused: false, resumesAt: null, intervalMs: 2000 }));
    expect(result.current.pause).toBeNull();
    // Playing again: silence means a dead socket once more.
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), { timeout: 1000 });
  });

  it("drops a silent socket during a live game and reconnects", async () => {
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply(makeBalls([1], { game: 3 })),
    });
    const { result } = renderHook(() => useLiveMatch("demo", fast));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const silent = FakeWebSocket.latest();
    act(() => silent.open());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), { timeout: 1000 });
    expect(silent.closedByClient).toBe(true);
    expect(FakeWebSocket.latest().since).toBe("1");
  });

  it("moves to the next game when its first ball arrives and loads that game", async () => {
    const game3 = makeBalls([1, 1], { game: 3 });
    const game4 = makeBalls([4, 2], { game: 4, startSeq: 3 });
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply(game3),
      "GET /api/matches/demo/balls?game=4&since=0": () => ballsReply(game4),
    });
    const { result } = renderHook(() => useLiveMatch("demo", fast));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const ws = FakeWebSocket.latest();
    act(() => {
      ws.open();
      ws.emit(game4[1]); // this client missed seq 3
    });
    expect(result.current.gameNo).toBe(4);
    await waitFor(() => expect(result.current.balls.map((b) => b.seq)).toEqual([3, 4]));
    expect(result.current.scorecard?.innings[0]?.runs).toBe(6);
  });

  it("stops connecting when the match does not exist", async () => {
    mockApi({ "GET /api/matches/nope/scorecard": () => ({ status: 404, body: { error: "Match not found" } }) });
    const { result } = renderHook(() => useLiveMatch("nope", fast));
    await waitFor(() => expect(result.current.notFound).toBe(true));
    expect(FakeWebSocket.instances[0]!.closedByClient).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("closes the socket on unmount and does not reconnect", async () => {
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply([]),
    });
    const { result, unmount } = renderHook(() => useLiveMatch("demo", fast));
    await waitFor(() => expect(result.current.loading).toBe(false));
    unmount();
    expect(FakeWebSocket.latest().closedByClient).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});

describe("match screen", () => {
  const firstInnings = makeBalls([1, 0, 4, 6, 2, 1, 1]);

  function mockMatch(balls = firstInnings) {
    mockApi({
      "GET /api/matches/demo/scorecard": () => scorecardReply(),
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply(balls.map((b) => ({ ...b, game_no: 3 }))),
    });
  }

  it("shows the score, the over so far and the feed newest first", async () => {
    mockMatch();
    renderApp("/match/demo");

    const score = await screen.findByRole("region", { name: "Score" });
    expect(score).toHaveTextContent("Coastal Cyclones");
    expect(score).toHaveTextContent("15/0");
    expect(score).toHaveTextContent("1.1 of 5 overs");
    expect(score).toHaveTextContent("Highland Hawks");
    expect(score).toHaveTextContent("Yet to bat");

    const over = screen.getByRole("list", { name: "Over 2 so far" });
    expect(within(over).getAllByRole("listitem")).toHaveLength(6); // 1 bowled, 5 to come

    const feed = screen.getByRole("list", { name: "Ball by ball" });
    const rows = within(feed).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("1.1");
    expect(rows[1]).toHaveTextContent("End of over 1: 14 runs, Coastal Cyclones 14/0");
    expect(within(feed).getByLabelText("Six")).toBeInTheDocument();
    expect(document.title).toBe("Coastal Cyclones vs Highland Hawks | Krikbuzz Live");
  });

  it("updates the score when a live ball arrives", async () => {
    mockMatch();
    renderApp("/match/demo");
    await screen.findByRole("region", { name: "Score" });
    const next = makeBalls([0, 0, 0, 0, 0, 0, 0, 0, 4], { game: 3 })[8]!;
    act(() => {
      FakeWebSocket.latest().open();
      FakeWebSocket.latest().emit({ ...next, over_no: 1, ball_in_over: 1, seq: 8 });
    });
    expect(screen.getByRole("region", { name: "Score" })).toHaveTextContent("19/0");
  });

  it("shows the chase in the second innings", async () => {
    const first = makeBalls([6, 6, 6, 6, 6, 6]); // 36
    const second = makeBalls([4], { innings: 2, startSeq: 7, team: "Highland Hawks" });
    mockMatch([...first, ...second]);
    renderApp("/match/demo");
    const score = await screen.findByRole("region", { name: "Score" });
    expect(score).toHaveTextContent("Highland Hawks4/0");
    expect(score).toHaveTextContent("Need 33 runs from 29 balls");
    expect(score).toHaveTextContent("Coastal Cyclones36/0");
  });

  it("tells the fan it is reconnecting and keeps the score on screen", async () => {
    mockMatch();
    renderApp("/match/demo");
    await screen.findByRole("region", { name: "Score" });
    act(() => FakeWebSocket.latest().serverClose());
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting. You will get every ball you missed.");
    expect(screen.getByRole("region", { name: "Score" })).toHaveTextContent("15/0");
  });

  it("switches to the scorecard with the arrow keys", async () => {
    mockMatch();
    renderApp("/match/demo");
    const live = await screen.findByRole("tab", { name: "Live" });
    expect(live).toHaveAttribute("aria-selected", "true");
    live.focus();
    await userEvent.keyboard("{ArrowRight}");
    const scorecardTab = screen.getByRole("tab", { name: "Scorecard" });
    expect(scorecardTab).toHaveFocus();
    expect(scorecardTab).toHaveAttribute("aria-selected", "true");
    const panel = screen.getByRole("tabpanel", { name: "Scorecard" });
    const batting = within(panel).getByRole("table", { name: "Coastal Cyclones batting" });
    expect(within(batting).getByRole("row", { name: /Arin Vale/ })).toHaveTextContent("Not out");
    expect(within(panel).getByRole("table", { name: "Highland Hawks bowling" })).toHaveTextContent("Kiran Holt");
  });

  it("announces each finished over politely, not each ball", async () => {
    mockMatch();
    renderApp("/match/demo");
    await screen.findByRole("region", { name: "Score" });
    const region = document.querySelector('[aria-live="polite"]');
    expect(region).toHaveTextContent("End of over 1: 14 runs, Coastal Cyclones 14/0");
  });

  it("shows an empty feed before the first ball of a game", async () => {
    mockMatch([]);
    renderApp("/match/demo");
    expect(await screen.findByRole("heading", { name: "No balls yet" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Score" })).toHaveTextContent("The first ball is about to be bowled.");
  });

  it("shows an error with Retry when the match cannot load", async () => {
    let calls = 0;
    mockApi({
      "GET /api/matches/demo/scorecard": () => {
        calls += 1;
        return calls === 1 ? { status: 503, body: { error: "Service unavailable" } } : scorecardReply();
      },
      "GET /api/matches/demo/balls?game=3&since=0": () => ballsReply(firstInnings),
    });
    renderApp("/match/demo");
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on the server. Try again.");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("region", { name: "Score" })).toHaveTextContent("15/0");
  });
});
