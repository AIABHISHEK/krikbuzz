import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setToken } from "../src/auth/tokenStorage";
import { renderApp } from "./helpers";
import { FakeWebSocket, makeBalls } from "./live-helpers";
import { matchRoutes } from "./match-routes";
import { setScreen } from "./screen";

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
  setToken("tok");
});

const tabNames = (list: HTMLElement) => within(list).getAllByRole("tab").map((t) => t.textContent);

describe("match screen layout", () => {
  it("on a phone: one row of five tabs, predict on the Live tab, chat on its own tab", async () => {
    matchRoutes();
    renderApp("/match/demo");
    const tabs = await screen.findByRole("tablist", { name: "Match sections" });
    expect(tabNames(tabs)).toEqual(["Live", "Scorecard", "Leaderboard", "Chat", "Ask"]);
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(within(screen.getByRole("tabpanel")).getByRole("radiogroup")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Fan chat" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Chat" }));
    await screen.findByText("Hawks can chase this");
    // On a phone the page scrolls, not the message box.
    expect(screen.queryByRole("region", { name: "Chat messages" })).not.toBeInTheDocument();
  });

  it("from 1024px: feed and scorecard on the left; predict, chat, ask and leaderboard on the right", async () => {
    setScreen(1280);
    matchRoutes();
    renderApp("/match/demo");
    const main = await screen.findByRole("tablist", { name: "Match sections" });
    expect(tabNames(main)).toEqual(["Live", "Scorecard"]);
    const side = screen.getByRole("complementary", { name: "Predict and fans" });
    expect(tabNames(within(side).getByRole("tablist", { name: "Fan sections" }))).toEqual(["Chat", "Ask", "Leaderboard"]);
    // Predict sits above the side tabs, not in the feed; chat shows next to the feed.
    expect(within(side).getByRole("radiogroup")).toBeInTheDocument();
    expect(screen.getAllByRole("radiogroup")).toHaveLength(1);
    expect(await within(side).findByText("Hawks can chase this")).toBeInTheDocument();
    // Its messages scroll in their own box, which the keyboard can reach.
    expect(within(side).getByRole("region", { name: "Chat messages" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("list", { name: "Ball by ball" })).toBeInTheDocument();
    // Each column switches on its own.
    await userEvent.click(within(main).getByRole("tab", { name: "Scorecard" }));
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(within(side).getByRole("tab", { name: "Leaderboard" }));
    expect(await within(side).findByRole("list", { name: "Game 3 leaderboard" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Scorecard" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tabpanel")).toHaveLength(2);
  });

  it("keeps the fan's place, Ask answers and the chat when the window is resized", async () => {
    const fetchMock = matchRoutes();
    renderApp("/match/demo");
    await userEvent.click(await screen.findByRole("tab", { name: "Ask" }));
    await userEvent.click(screen.getByRole("button", { name: "Who is the top scorer?" }));
    expect(await screen.findByText("Arin Vale top-scored with 11.")).toBeInTheDocument();

    setScreen(1280);
    const side = screen.getByRole("complementary", { name: "Predict and fans" });
    expect(within(side).getByRole("tab", { name: "Ask" })).toHaveAttribute("aria-selected", "true");
    expect(within(side).getByText("Arin Vale top-scored with 11.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Live" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(within(side).getByRole("tab", { name: "Chat" }));
    expect(await within(side).findByText("Hawks can chase this")).toBeInTheDocument();

    setScreen(390);
    // Back on the phone, the last column the fan used decides the tab.
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Hawks can chase this")).toBeInTheDocument();
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    // One socket the whole time.
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/matches/demo/ask")).toHaveLength(1);
  });

  it("chat keeps list semantics inside its live log", async () => {
    matchRoutes();
    renderApp("/match/demo");
    await userEvent.click(await screen.findByRole("tab", { name: "Chat" }));
    const log = await screen.findByRole("log", { name: "Messages" });
    await waitFor(() => expect(within(log).getByRole("list")).toBeInTheDocument());
    expect(within(within(log).getByRole("list")).getAllByRole("listitem")).toHaveLength(1);
  });

  it("in the side column, chat follows new messages inside its own box", async () => {
    setScreen(1280);
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: scrollTo });
    const windowScroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    matchRoutes();
    renderApp("/match/demo");
    await screen.findByText("Hawks can chase this");
    expect(scrollTo).toHaveBeenCalled();
    expect(windowScroll).not.toHaveBeenCalled();
    delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo;
  });

  it("gives the compact board on short screens the first innings' score, in a chase only", async () => {
    const balls = [...makeBalls(Array(30).fill(1), { game: 3 }), ...makeBalls([4], { game: 3, innings: 2, team: "Highland Hawks", startSeq: 31 })];
    matchRoutes({ extra: { "GET /api/matches/demo/balls?game=3&since=0": () => ({ body: { balls, hasMore: false } }) } });
    const { container } = renderApp("/match/demo");
    await screen.findByText("Need 27 runs from 29 balls");
    // CSS shows one or the other: the full board's other-team row, or this line when short.
    expect(container.querySelector(".kb-scoreboard__compact-only")).toHaveTextContent("Coastal Cyclones 30/0");
    expect(container.querySelector(".kb-scoreboard__row.kb-scoreboard__full-only")).toHaveTextContent("Coastal Cyclones30/0");
  });
});
