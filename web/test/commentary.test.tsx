import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentaryMessage } from "../src/api/types";
import { demoMatch, mockApi, renderApp } from "./helpers";
import { FakeWebSocket, makeBalls } from "./live-helpers";

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

const line = (seq: number, text: string, source: "ai" | "template" = "ai"): CommentaryMessage => ({
  type: "commentary", matchId: "demo", seq, text, source, createdAt: "2026-12-25T14:12:00.000Z",
});

type Routes = Parameters<typeof mockApi>[0];
function routes(extra: Routes = {}) {
  return mockApi({
    "GET /api/auth/me": () => ({ status: 401, body: { error: "Unauthorized" } }),
    "GET /api/matches/demo/scorecard": () => ({
      body: { match: demoMatch, gameNo: 3, scorecard: { oversPerInnings: 5, innings: [], result: null } },
    }),
    "GET /api/matches/demo/balls?game=3&since=0": () => ({ body: { balls: makeBalls([0, 4], { game: 3 }), hasMore: false } }),
    "GET /api/matches/demo/commentary?game=3&since=0": () => ({
      body: { commentary: [line(1, "Kiran Holt to Arin Vale, no run.", "template"), line(2, "FOUR! Vale finds the gap.")], hasMore: false },
    }),
    ...extra,
  });
}

const feed = () => screen.findByRole("list", { name: "Ball by ball" });

describe("commentary in the ball feed", () => {
  it("shows each ball's stored line under its outcome", async () => {
    routes();
    renderApp("/match/demo");
    const list = await feed();
    const four = await within(list).findByText("FOUR! Vale finds the gap.");
    expect(four.closest("li")).toHaveTextContent("Kiran Holt to Arin Vale, four");
    expect(within(list).getByText("Kiran Holt to Arin Vale, no run.")).toBeInTheDocument();
  });

  it("shows a new ball at once and its line when it arrives", async () => {
    routes();
    renderApp("/match/demo");
    const list = await feed();
    await within(list).findByText("FOUR! Vale finds the gap.");
    const [third] = makeBalls([0, 4, 6], { game: 3 }).slice(2);
    act(() => {
      FakeWebSocket.latest().open();
      FakeWebSocket.latest().emit(third);
    });
    const row = within(list).getAllByRole("listitem")[0]!;
    expect(row).toHaveTextContent("six");
    expect(row.querySelector(".kb-feed__comment")).toBeNull();

    act(() => FakeWebSocket.latest().emit(line(3, "SIX! Into the stands.")));
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("SIX! Into the stands.");
  });

  it("still shows every ball when commentary cannot load", async () => {
    routes({ "GET /api/matches/demo/commentary?game=3&since=0": () => ({ status: 500, body: { error: "Internal server error" } }) });
    renderApp("/match/demo");
    const list = await feed();
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    expect(list.querySelector(".kb-feed__comment")).toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reloads the game's lines after the socket reconnects", async () => {
    let calls = 0;
    routes({
      "GET /api/matches/demo/commentary?game=3&since=0": () => {
        calls += 1;
        const lines = [line(1, "Dot ball.")];
        if (calls > 1) lines.push(line(2, "Missed while offline."));
        return { body: { commentary: lines, hasMore: false } };
      },
    });
    renderApp("/match/demo");
    const list = await feed();
    await within(list).findByText("Dot ball.");
    expect(within(list).queryByText("Missed while offline.")).not.toBeInTheDocument();
    act(() => FakeWebSocket.latest().open());
    act(() => FakeWebSocket.latest().serverClose());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), { timeout: 3000 });
    act(() => FakeWebSocket.latest().open());
    expect(await within(list).findByText("Missed while offline.")).toBeInTheDocument();
  });
});
