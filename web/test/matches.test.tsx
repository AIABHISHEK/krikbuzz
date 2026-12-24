import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { demoMatch, mockApi, renderApp } from "./helpers";

describe("match list", () => {
  it("lists matches with their status and links to each match", async () => {
    mockApi({ "GET /api/matches": () => ({ body: { matches: [demoMatch] } }) });
    renderApp("/");

    const link = await screen.findByRole("link", { name: /Coastal Cyclones vs Highland Hawks/ });
    expect(link).toHaveAttribute("href", "/match/demo");
    expect(link).toHaveTextContent("Live");
    expect(link).toHaveTextContent("5 overs a side");
  });

  it("shows an empty state when there are no matches", async () => {
    mockApi({ "GET /api/matches": () => ({ body: { matches: [] } }) });
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "No matches right now" })).toBeInTheDocument();
  });

  it("shows an error with Retry, and Retry loads again", async () => {
    let calls = 0;
    mockApi({
      "GET /api/matches": () => {
        calls += 1;
        return calls === 1 ? Promise.reject(new TypeError("Failed to fetch")) : { body: { matches: [demoMatch] } };
      },
    });
    renderApp("/");

    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the server. Check your connection.");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: /Coastal Cyclones vs Highland Hawks/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("match page", () => {
  it("shows the current score snapshot", async () => {
    mockApi({
      "GET /api/matches/demo/scorecard": () => ({
        body: {
          match: demoMatch,
          gameNo: 3,
          scorecard: {
            oversPerInnings: 5,
            innings: [{ innings: 1, battingTeam: "Coastal Cyclones", runs: 52, wickets: 4, overs: "5.0" }],
            result: null,
          },
        },
      }),
    });
    renderApp("/match/demo");

    expect(await screen.findByRole("heading", { name: "Coastal Cyclones vs Highland Hawks" })).toBeInTheDocument();
    expect(screen.getByText("52/4")).toBeInTheDocument();
  });

  it("says when a match does not exist", async () => {
    mockApi({ "GET /api/matches/nope/scorecard": () => ({ status: 404, body: { error: "Match not found" } }) });
    renderApp("/match/nope");
    expect(await screen.findByRole("heading", { level: 1, name: "Match not found" })).toBeInTheDocument();
  });

  it("shows a not found page for unknown paths", async () => {
    mockApi({});
    renderApp("/nowhere");
    expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
  });
});
