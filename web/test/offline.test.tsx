import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadSavedMatch, loadSavedMatchList, saveMatch } from "../src/live/offline";
import { initialLiveState, liveReducer } from "../src/live/state";
import { deferred, demoMatch, mockApi, renderApp } from "./helpers";
import { FakeWebSocket, makeBalls } from "./live-helpers";
import { matchRoutes } from "./match-routes";

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

const noNetwork = () => {
  throw new TypeError("Failed to fetch");
};
const offlineRoutes = () =>
  mockApi({
    "GET /api/auth/me": noNetwork,
    "GET /api/matches": noNetwork,
    "GET /api/matches/demo/scorecard": noNetwork,
    "GET /api/matches/demo/commentary?game=3&since=0": noNetwork,
    "GET /api/matches/demo/summaries?game=3": noNetwork,
  });

const score = () => screen.getByRole("region", { name: "Score" });

describe("offline scorecard", () => {
  it("saves the game on screen as balls arrive", async () => {
    matchRoutes({ signedIn: false });
    renderApp("/match/demo");
    await screen.findByRole("list", { name: "Ball by ball" });
    await waitFor(() => expect(loadSavedMatch("demo")?.balls).toHaveLength(4));
    act(() => {
      FakeWebSocket.latest().open();
      FakeWebSocket.latest().emit(makeBalls([1, 4, 0, 6, 2], { game: 3 })[4]);
    });
    await waitFor(() => expect(loadSavedMatch("demo")?.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5]));
    expect(loadSavedMatch("demo")).toMatchObject({ match: { id: "demo" }, gameNo: 3 });
  });

  it("opens offline with the saved scorecard and says so, then loads again when the server is back", async () => {
    saveMatch({ match: demoMatch, gameNo: 3, balls: makeBalls([1, 4, 0, 6], { game: 3 }) });
    const fetchMock = offlineRoutes();
    renderApp("/match/demo");
    expect(await screen.findByText("You're offline. Showing the scorecard saved after 0.4 overs.")).toBeInTheDocument();
    expect(within(score()).getByText("11/0")).toBeInTheDocument();
    // Not "Live": this is the saved game.
    expect(within(score()).getByText("Saved")).toBeInTheDocument();
    expect(within(score()).queryByText("Live")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Reconnecting/)).not.toBeInTheDocument();
    // The first socket was opened before anything loaded; the retry asks for what came after the saved balls.
    act(() => FakeWebSocket.latest().serverClose());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), { timeout: 3000 });
    expect(FakeWebSocket.latest().since).toBe("4");
    expect(screen.getByText(/^You're offline/)).toBeInTheDocument();

    // Back online: the socket opens, the match loads again, and the note goes.
    const balls = deferred();
    matchRoutes({ signedIn: false, extra: { "GET /api/matches/demo/balls?game=3&since=0": () => balls.promise } });
    act(() => FakeWebSocket.latest().open());
    await waitFor(() => expect(screen.queryByText(/^You're offline/)).not.toBeInTheDocument());
    expect(within(score()).getByText("Live")).toBeInTheDocument();
    // While the balls reload, the saved score stays on screen (no loading skeleton).
    expect(within(score()).getByText("11/0")).toBeInTheDocument();
    expect(screen.queryByText("Loading match")).not.toBeInTheDocument();
    balls.resolve({ body: { balls: makeBalls([1, 4, 0, 6, 6], { game: 3 }), hasMore: false } });
    expect(await within(score()).findByText("17/0")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalled();
  });

  it("keeps the saved game until the new one has fully loaded", async () => {
    saveMatch({ match: demoMatch, gameNo: 3, balls: makeBalls([1, 4, 0, 6], { game: 3 }) });
    const balls = deferred();
    matchRoutes({ signedIn: false, extra: { "GET /api/matches/demo/balls?game=3&since=0": () => balls.promise } });
    renderApp("/match/demo");
    await screen.findByText("Loading match");
    await new Promise((r) => setTimeout(r, 20));
    expect(loadSavedMatch("demo")?.balls).toHaveLength(4);
    balls.resolve({ body: { balls: makeBalls([1, 4, 0, 6, 1, 1], { game: 3 }), hasMore: false } });
    await waitFor(() => expect(loadSavedMatch("demo")?.balls).toHaveLength(6));
  });

  it("shows the usual error when offline with nothing saved", async () => {
    offlineRoutes();
    renderApp("/match/demo");
    expect(await screen.findByText("Can't reach the server. Check your connection.")).toBeInTheDocument();
    expect(screen.queryByText(/^You're offline/)).not.toBeInTheDocument();
  });

  it("opens the match list offline from the list saved last time", async () => {
    mockApi({
      "GET /api/auth/me": () => ({ status: 401, body: { error: "Unauthorized" } }),
      "GET /api/matches": () => ({ body: { matches: [demoMatch] } }),
    });
    const first = renderApp("/");
    await screen.findByText(demoMatch.title);
    await waitFor(() => expect(loadSavedMatchList()?.matches).toHaveLength(1));
    first.unmount();

    offlineRoutes();
    renderApp("/");
    expect(await screen.findByText("You're offline. This list was saved earlier and may be out of date.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Coastal Cyclones vs Highland Hawks/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("saved data", () => {
  it("ignores another match's data and anything unreadable", () => {
    saveMatch({ match: demoMatch, gameNo: 3, balls: [] });
    localStorage.setItem("krikbuzz.saved.match.other", localStorage.getItem("krikbuzz.saved.match.demo")!);
    expect(loadSavedMatch("other")).toBeNull();
    expect(loadSavedMatch("demo")).not.toBeNull();
    localStorage.setItem("krikbuzz.saved.match.demo", "{not json");
    expect(loadSavedMatch("demo")).toBeNull();
    localStorage.setItem("krikbuzz.saved.match.demo", JSON.stringify({ match: demoMatch, gameNo: "3", balls: [] }));
    expect(loadSavedMatch("demo")).toBeNull();
  });

  it("never replaces data that came from the server", () => {
    const live = liveReducer(initialLiveState, { type: "match", match: demoMatch, gameNo: 4 });
    const after = liveReducer(live, { type: "restore", match: demoMatch, gameNo: 3, balls: makeBalls([6], { game: 3 }), savedAt: "x" });
    expect(after).toBe(live);
  });
});
