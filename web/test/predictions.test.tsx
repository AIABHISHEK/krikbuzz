import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BallMessage, Prediction } from "../src/api/types";
import { setToken } from "../src/auth/tokenStorage";
import { useLeaderboard } from "../src/live/useLeaderboard";
import { demoMatch, fan, mockApi, renderApp } from "./helpers";
import { FakeWebSocket, makeBalls } from "./live-helpers";

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

const scorecardReply = () => ({ body: { match: demoMatch, gameNo: 3, scorecard: { oversPerInnings: 5, innings: [], result: null } } });
const stored = makeBalls([1, 1], { game: 3 }); // over 0 under way, so over 1 is open

const prediction = (over: number, bucket: Prediction["bucket"]): Prediction => ({
  id: "p1", matchId: "demo", gameNo: 3, innings: 1, over, bucket, points: null, createdAt: "2026-12-25T10:00:00.000Z",
});

function routes(extra: Record<string, Parameters<typeof mockApi>[0][string]> = {}) {
  return mockApi({
    "GET /api/auth/me": () => ({ body: { user: fan } }),
    "GET /api/matches/demo/scorecard": scorecardReply,
    "GET /api/matches/demo/balls?game=3&since=0": () => ({ body: { balls: stored, hasMore: false } }),
    "GET /api/matches/demo/predictions/me?game=3": () => ({ body: { gameNo: 3, predictions: [] } }),
    ...extra,
  });
}

describe("predict card", () => {
  it("asks signed-out fans to log in, coming back to the match", async () => {
    routes();
    renderApp("/match/demo");
    const card = await screen.findByRole("region", { name: "Over 2: how many runs?" });
    expect(within(card).getAllByRole("radio")).toHaveLength(3);
    expect(within(card).getByRole("link", { name: "Log in to predict" })).toHaveAttribute("href", "/login");
    expect(card).toHaveTextContent("Right bucket 10 points, next to it 3. Closes when the over starts.");
  });

  it("locks in a pick for the next over, sending over as 0-based", async () => {
    setToken("tok");
    const fetchMock = routes({
      "POST /api/matches/demo/predictions": () => ({ status: 201, body: { prediction: prediction(1, "6-10") } }),
    });
    renderApp("/match/demo");
    const card = await screen.findByRole("region", { name: "Over 2: how many runs?" });
    const lock = within(card).getByRole("button", { name: "Pick a bucket" });
    expect(lock).toBeDisabled();

    await userEvent.click(within(card).getByRole("radio", { name: "6–10" }));
    expect(within(card).getByRole("radio", { name: "6–10" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(within(card).getByRole("button", { name: "Lock in 6–10" }));

    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ innings: 1, over: 1, bucket: "6-10" });
    expect(await screen.findByRole("region", { name: "Over 2: you picked 6–10" })).toHaveTextContent(
      "Locked in. Scored when the over ends.",
    );
    expect(within(screen.getByRole("region", { name: /Over 2/ })).getByRole("radio", { name: "6–10" })).toBeDisabled();
  });

  it("moves the choice with the arrow keys", async () => {
    setToken("tok");
    routes();
    renderApp("/match/demo");
    const card = await screen.findByRole("region", { name: "Over 2: how many runs?" });
    within(card).getByRole("radio", { name: "0–5" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(within(card).getByRole("radio", { name: "6–10" })).toHaveFocus();
    expect(within(card).getByRole("radio", { name: "6–10" })).toHaveAttribute("aria-checked", "true");
  });

  it("shows the existing pick when the server says it was already made (409)", async () => {
    setToken("tok");
    routes({
      "POST /api/matches/demo/predictions": () => ({
        status: 409,
        body: { error: "You already predicted this over", prediction: prediction(1, "11+") },
      }),
    });
    renderApp("/match/demo");
    const card = await screen.findByRole("region", { name: "Over 2: how many runs?" });
    await userEvent.click(within(card).getByRole("radio", { name: "0–5" }));
    await userEvent.click(within(card).getByRole("button", { name: "Lock in 0–5" }));
    expect(await screen.findByRole("region", { name: "Over 2: you picked 11+" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says why when the over has already started (422)", async () => {
    setToken("tok");
    routes({
      "POST /api/matches/demo/predictions": () => ({
        status: 422,
        body: { error: "This over has started, so predictions for it are locked" },
      }),
    });
    renderApp("/match/demo");
    const card = await screen.findByRole("region", { name: "Over 2: how many runs?" });
    await userEvent.click(within(card).getByRole("radio", { name: "11+" }));
    await userEvent.click(within(card).getByRole("button", { name: "Lock in 11+" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("This over has started, so predictions for it are locked");
  });

  it("shows the pick as locked while its over is bowled, then the points when it ends", async () => {
    setToken("tok");
    routes({
      "GET /api/matches/demo/predictions/me?game=3": () => ({ body: { gameNo: 3, predictions: [prediction(0, "6-10")] } }),
    });
    renderApp("/match/demo");
    const card = await screen.findByRole("region", { name: "Over 2: how many runs?" });
    expect(await within(card).findByText("Over 1: you picked 6–10. Locked. The over is being bowled.")).toBeInTheDocument();

    const rest: BallMessage[] = makeBalls([1, 1, 4, 1, 1, 1], { game: 3 }).slice(2); // over 0 ends on 9 runs
    act(() => {
      FakeWebSocket.latest().open();
      for (const b of rest) FakeWebSocket.latest().emit(b);
    });
    expect(await screen.findByText(/Over 1 went for 9 runs\. You picked 6–10\./)).toBeInTheDocument();
    expect(screen.getByText("+10 points")).toBeInTheDocument();
  });
});

describe("leaderboard tab", () => {
  const board = (overrides = {}) => ({
    body: {
      gameNo: 3,
      leaderboard: [
        { rank: 1, name: "Meera", points: 13, predictions: 2, you: false },
        { rank: 2, name: "Asha", points: 10, predictions: 1, you: true },
        { rank: 2, name: "Rohan", points: 10, predictions: 2, you: false },
      ],
      me: { rank: 2, name: "Asha", points: 10, predictions: 1, you: true },
      total: 3,
      ...overrides,
    },
  });

  it("ranks fans of this game and marks the signed-in fan", async () => {
    setToken("tok");
    routes({ "GET /api/matches/demo/leaderboard?game=3": () => board() });
    renderApp("/match/demo");
    await userEvent.click(await screen.findByRole("tab", { name: "Leaderboard" }));
    const list = await screen.findByRole("list", { name: "Game 3 leaderboard" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual(["1Meera13", "2AshaYou10", "2Rohan10"]);
    expect(rows[1]).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("heading", { name: "Game 3 leaderboard" })).toBeInTheDocument();
  });

  it("pins the fan's own row when they are outside the top list", async () => {
    setToken("tok");
    routes({
      "GET /api/matches/demo/leaderboard?game=3": () =>
        board({
          leaderboard: [{ rank: 1, name: "Meera", points: 13, predictions: 2, you: false }],
          me: { rank: 51, name: "Asha", points: 0, predictions: 1, you: true },
        }),
    });
    renderApp("/match/demo");
    await userEvent.click(await screen.findByRole("tab", { name: "Leaderboard" }));
    expect(await screen.findByRole("list", { name: "Your place" })).toHaveTextContent("51AshaYou0");
  });

  it("invites fans to predict when nobody has points", async () => {
    routes({ "GET /api/matches/demo/leaderboard?game=3": () => board({ leaderboard: [], me: null, total: 0 }) });
    renderApp("/match/demo");
    await userEvent.click(await screen.findByRole("tab", { name: "Leaderboard" }));
    expect(await screen.findByRole("heading", { name: "No points yet" })).toBeInTheDocument();
    expect(screen.getByText("Predict the next over to get on the board.")).toBeInTheDocument();
  });

  it("reloads a moment after each over ends, and only while open", async () => {
    let calls = 0;
    mockApi({
      "GET /api/matches/demo/leaderboard?game=3": () => {
        calls += 1;
        return board({ total: calls });
      },
    });
    const { result, rerender } = renderHook((p: { active: boolean; overKey: string }) =>
      useLeaderboard("demo", 3, { ...p, refreshDelayMs: 30 }), { initialProps: { active: true, overKey: "0" } });
    await waitFor(() => expect(result.current.data?.total).toBe(1));

    rerender({ active: true, overKey: "1" });
    expect(result.current.data?.total).toBe(1); // old board stays while waiting
    await waitFor(() => expect(result.current.data?.total).toBe(2));

    rerender({ active: false, overKey: "2" });
    await new Promise((r) => setTimeout(r, 60));
    expect(calls).toBe(2);
  });
});
