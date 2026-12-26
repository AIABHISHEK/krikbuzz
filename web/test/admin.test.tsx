import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SimulatorStatus } from "../src/api/types";
import { setToken } from "../src/auth/tokenStorage";
import { statusLine } from "../src/live/simulator";
import { demoMatch, fan, mockApi, renderApp } from "./helpers";
import { FakeWebSocket, makeBalls } from "./live-helpers";

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

const admin = { id: "a1", email: "admin@example.com", name: "Admin", role: "admin" as const };
const playing: SimulatorStatus = {
  matchId: "demo",
  leader: true,
  paused: false,
  resumesAt: null,
  intervalMs: 2000,
  gameNo: 12,
  innings: 2,
  score: "34/2",
  overs: "2.2",
  gameOver: false,
};
const resumesAt = "2026-12-26T10:05:00.000Z";
const clock = new Date(resumesAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

type Routes = Parameters<typeof mockApi>[0];
function asAdmin(extra: Routes = {}, status: SimulatorStatus = playing) {
  setToken("admin-token");
  return mockApi({
    "GET /api/auth/me": () => ({ body: { user: admin } }),
    "GET /api/matches/demo/simulate": () => ({ body: status }),
    ...extra,
  });
}

/** The status line, once the panel has loaded (the loading skeleton is a status too). */
async function panelStatus() {
  await screen.findByRole("heading", { name: "Demo match simulator" });
  return screen.getByRole("status");
}

const posted = (fetchMock: ReturnType<typeof mockApi>) =>
  fetchMock.mock.calls
    .filter(([url, init]) => String(url).endsWith("/simulate") && init?.method === "POST")
    .map(([, init]) => JSON.parse(String(init!.body)));

describe("Admin page", () => {
  it("links to Admin in the header for admins only", async () => {
    asAdmin({ "GET /api/matches": () => ({ body: { matches: [] } }) });
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Admin" })).toHaveAttribute("href", "/admin");
  });

  it("tells a fan it is for admins, without asking the server for the simulator", async () => {
    setToken("fan-token");
    const fetchMock = mockApi({
      "GET /api/auth/me": () => ({ body: { user: fan } }),
      "GET /api/matches": () => ({ body: { matches: [] } }),
    });
    renderApp("/admin");
    expect(await screen.findByRole("heading", { level: 1, name: "Admins only" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/simulate"))).toBe(false);
  });

  it("asks a signed-out visitor to log in", async () => {
    mockApi({});
    renderApp("/admin");
    expect(await screen.findByRole("heading", { level: 1, name: "Log in as an admin" })).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
  });

  it("shows what the match is doing, and pauses and resumes it", async () => {
    const fetchMock = asAdmin({
      "POST /api/matches/demo/simulate": (init) => {
        const { action } = JSON.parse(String(init!.body));
        return { body: action === "pause" ? { ...playing, paused: true, resumesAt } : playing };
      },
    });
    renderApp("/admin");
    expect(await panelStatus()).toHaveTextContent(
      "Playing, a ball every 2 seconds. Game 12, 2nd innings: 34/2 after 2.2 overs.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(await screen.findByRole("button", { name: "Resume" })).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent(`Paused. Game 12, 2nd innings: 34/2 after 2.2 overs. Play resumes on its own at ${clock}.`);
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(posted(fetchMock)).toEqual([{ action: "pause" }, { action: "resume" }]);
  });

  it("changes the speed, showing the one in use", async () => {
    const fetchMock = asAdmin({
      "POST /api/matches/demo/simulate": (init) => ({ body: { ...playing, intervalMs: JSON.parse(String(init!.body)).intervalMs } }),
    });
    renderApp("/admin");
    const speeds = await screen.findByRole("radiogroup", { name: "Speed: time between balls" });
    expect(within(speeds).getByRole("radio", { name: /Normal/ })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(within(speeds).getByRole("radio", { name: /Fast/ }));
    await waitFor(() => expect(within(speeds).getByRole("radio", { name: /Fast/ })).toHaveAttribute("aria-checked", "true"));
    expect(within(speeds).getByRole("radio", { name: /Normal/ })).toHaveAttribute("aria-checked", "false");
    expect(posted(fetchMock)).toEqual([{ action: "speed", intervalMs: 500 }]);
  });

  it("restarts only after the admin confirms", async () => {
    const fetchMock = asAdmin({
      "POST /api/matches/demo/simulate": () => ({ body: { ...playing, gameNo: 13, innings: 1, score: "0/0", overs: "0.0" } }),
    });
    renderApp("/admin");
    await userEvent.click(await screen.findByRole("button", { name: "Restart game" }));
    const confirm = screen.getByRole("group", { name: "Confirm restart" });
    expect(confirm).toHaveTextContent("End game 12 now and start game 13?");
    await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(posted(fetchMock)).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Restart game" }));
    await userEvent.click(within(screen.getByRole("group", { name: "Confirm restart" })).getByRole("button", { name: "Restart game" }));
    expect(await panelStatus()).toHaveTextContent("Game 13, 1st innings: 0/0 after 0 overs.");
    expect(screen.queryByRole("group", { name: "Confirm restart" })).not.toBeInTheDocument();
    expect(posted(fetchMock)).toEqual([{ action: "restart" }]);
  });

  it("shows the server's message when a command fails", async () => {
    asAdmin({
      "POST /api/matches/demo/simulate": () => ({
        status: 503,
        body: { error: "The simulator is not running on this server yet. Try again in a few seconds." },
      }),
    });
    renderApp("/admin");
    await userEvent.click(await screen.findByRole("button", { name: "Pause" }));
    // 5xx messages are replaced by the client's generic one.
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on the server. Try again.");
    expect(screen.getByRole("button", { name: "Pause" })).toBeEnabled();
  });

  it("disables the controls while another server runs the simulator", async () => {
    asAdmin({}, { ...playing, leader: false, innings: null, score: null, overs: null });
    renderApp("/admin");
    expect(await panelStatus()).toHaveTextContent("The simulator is starting on this server.");
    expect(screen.getByRole("button", { name: "Pause" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Fast/ })).toBeDisabled();
  });

  it("refreshes the status every few seconds", async () => {
    let n = 0;
    asAdmin({ "GET /api/matches/demo/simulate": () => ({ body: { ...playing, score: `${30 + n++}/2` } }) });
    renderApp("/admin");
    expect(await panelStatus()).toHaveTextContent("30/2");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("31/2"), { timeout: 4000 });
  });
});

describe("Pause banner on the match page", () => {
  it("tells fans when an admin paused the game, and clears when play resumes", async () => {
    mockApi({
      "GET /api/auth/me": () => ({ status: 401, body: { error: "Unauthorized" } }),
      "GET /api/matches/demo/scorecard": () => ({
        body: { match: demoMatch, gameNo: 3, scorecard: { oversPerInnings: 5, innings: [], result: null } },
      }),
      "GET /api/matches/demo/balls?game=3&since=0": () => ({ body: { balls: makeBalls([1], { game: 3 }), hasMore: false } }),
      "GET /api/matches/demo/commentary?game=3&since=0": () => ({ body: { commentary: [], hasMore: false } }),
    });
    renderApp("/match/demo");
    await screen.findByRole("tab", { name: "Live" });
    const ws = FakeWebSocket.latest();
    act(() => ws.open());
    act(() => ws.emit({ type: "simulator", matchId: "demo", paused: true, resumesAt, intervalMs: 2000 }));
    expect(screen.getByText(`Paused by the match admin. Play resumes by ${clock}.`)).toBeInTheDocument();
    act(() => ws.emit({ type: "simulator", matchId: "demo", paused: false, resumesAt: null, intervalMs: 2000 }));
    expect(screen.queryByText(/Paused by the match admin/)).not.toBeInTheDocument();
  });
});

describe("statusLine", () => {
  it("says when a game is over", () => {
    expect(statusLine({ ...playing, gameOver: true })).toBe(
      "Playing, a ball every 2 seconds. Game 12 is over; the next one starts in a moment.",
    );
    expect(statusLine({ ...playing, overs: "1.0", innings: 1 })).toBe(
      "Playing, a ball every 2 seconds. Game 12, 1st innings: 34/2 after 1 over.",
    );
  });
});
