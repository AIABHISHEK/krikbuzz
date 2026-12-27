import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setToken } from "../src/auth/tokenStorage";
import { mockApi, renderApp, demoMatch } from "./helpers";
import { FakeWebSocket } from "./live-helpers";
import { matchRoutes } from "./match-routes";
import { setScreen } from "./screen";

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

/**
 * axe-core's WCAG 2.2 AA and best-practice rules on the whole page. Colour contrast needs
 * real layout, which jsdom does not have: it is checked in a real browser instead.
 */
async function violations() {
  const result = await axe.run(document.body, {
    runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

describe("accessibility (axe)", () => {
  it.each([
    ["/", "Matches"],
    ["/login", "Log in"],
    ["/signup", "Create an account"],
    ["/no-such-page", "Page not found"],
  ])("%s has no violations", async (path, heading) => {
    mockApi({
      "GET /api/auth/me": () => ({ status: 401, body: { error: "Unauthorized" } }),
      "GET /api/matches": () => ({ body: { matches: [demoMatch] } }),
    });
    renderApp(path);
    await screen.findByRole("heading", { level: 1, name: heading });
    expect(await violations()).toEqual([]);
  });

  it.each([
    ["signed out", false],
    ["a fan", true],
  ])("every match tab on a phone has no violations, for %s", async (_who, signedIn) => {
    if (signedIn) setToken("tok");
    matchRoutes({ signedIn });
    renderApp("/match/demo");
    const tabs = await screen.findByRole("tablist", { name: "Match sections" });
    for (const tab of within(tabs).getAllByRole("tab")) {
      await userEvent.click(tab);
      await new Promise((r) => setTimeout(r, 50));
      expect({ tab: tab.textContent, violations: await violations() }).toEqual({ tab: tab.textContent, violations: [] });
    }
  });

  it("innings summaries in the feed and the scorecard have no violations", async () => {
    const summary = {
      type: "summary", matchId: "demo", game: 3, innings: 1, summary: "Coastal Cyclones made 11/0.",
      highlights: ["One.", "Two.", "Three."], source: "template", createdAt: "2026-12-27T10:00:00.000Z",
    };
    matchRoutes({ signedIn: false, extra: { "GET /api/matches/demo/summaries?game=3": () => ({ body: { game: 3, summaries: [summary] } }) } });
    renderApp("/match/demo");
    await screen.findByRole("region", { name: "Innings break" });
    expect(await violations()).toEqual([]);
    await userEvent.click(screen.getByRole("tab", { name: "Scorecard" }));
    await screen.findByRole("region", { name: "Coastal Cyclones innings summary" });
    expect(await violations()).toEqual([]);
  });

  it("the desktop match screen has no violations, with chat open next to the feed", async () => {
    setScreen(1280);
    setToken("tok");
    matchRoutes();
    renderApp("/match/demo");
    await screen.findByText("Hawks can chase this");
    expect(await violations()).toEqual([]);
  });

  it("the admin page has no violations", async () => {
    setToken("admin-token");
    mockApi({
      "GET /api/auth/me": () => ({ body: { user: { id: "a1", email: "admin@example.com", name: "Admin", role: "admin" } } }),
      "GET /api/matches/demo/simulate": () => ({
        body: { matchId: "demo", leader: true, paused: false, resumesAt: null, intervalMs: 2000, gameNo: 12, innings: 2, score: "34/2", overs: "2.2", gameOver: false },
      }),
    });
    renderApp("/admin");
    await screen.findByRole("button", { name: "Pause" });
    expect(await violations()).toEqual([]);
  });
});
