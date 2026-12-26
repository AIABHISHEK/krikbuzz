import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AskResponse } from "../src/api/types";
import { sourceLine, SUGGESTED_QUESTIONS } from "../src/live/ask";
import { demoMatch, mockApi, renderApp } from "./helpers";
import { FakeWebSocket, makeBalls } from "./live-helpers";

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

const asOf = { game: 3, innings: 1 as const, overs: "3.4" };
const answered = (answer: string, extra: Partial<AskResponse> = {}): AskResponse => ({
  answer, refused: false, source: "rules", asOf, ...extra,
});

type Routes = Parameters<typeof mockApi>[0];
function routes(extra: Routes = {}) {
  return mockApi({
    "GET /api/auth/me": () => ({ status: 401, body: { error: "Unauthorized" } }),
    "GET /api/matches/demo/scorecard": () => ({
      body: { match: demoMatch, gameNo: 3, scorecard: { oversPerInnings: 5, innings: [], result: null } },
    }),
    "GET /api/matches/demo/balls?game=3&since=0": () => ({ body: { balls: makeBalls([1], { game: 3 }), hasMore: false } }),
    "GET /api/matches/demo/commentary?game=3&since=0": () => ({ body: { commentary: [], hasMore: false } }),
    ...extra,
  });
}

async function openAsk() {
  await userEvent.click(await screen.findByRole("tab", { name: "Ask" }));
  return screen.findByRole("region", { name: "Ask the match" });
}

const askBody = (fetchMock: ReturnType<typeof routes>) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/ask")).map(([, init]) => JSON.parse(String(init!.body)));

describe("Ask the match", () => {
  it("asks a suggested question straight away and shows the answer with its source", async () => {
    let finish: (r: { body: AskResponse }) => void = () => {};
    const fetchMock = routes({ "POST /api/matches/demo/ask": () => new Promise((resolve) => (finish = resolve)) });
    renderApp("/match/demo");
    const panel = await openAsk();
    expect(within(panel).getByText(/Answers come only from this game's scorecard/)).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole("button", { name: "Who is the top scorer?" }));
    expect(askBody(fetchMock)).toEqual([{ question: "Who is the top scorer?" }]);
    const answers = within(panel).getByRole("list", { name: "Answers" });
    expect(within(answers).getByRole("status")).toHaveTextContent("Looking it up");
    expect(within(panel).getByRole("button", { name: "How many sixes?" })).toBeDisabled();

    act(() => finish({ body: answered("Bram Kessler, with 14 runs off 9 balls for Highland Hawks.") }));
    const card = await within(answers).findByText("Bram Kessler, with 14 runs off 9 balls for Highland Hawks.");
    expect(card.closest("li")).toHaveTextContent("Who is the top scorer?");
    expect(card.closest("li")).toHaveTextContent("From this game's scorecard, after 3.4 overs.");
    expect(answers).toHaveAttribute("aria-live", "polite");
  });

  it("shows a refusal on its own style, without a source line", async () => {
    routes({
      "POST /api/matches/demo/ask": () => ({
        body: answered("The match data doesn't show that. Try asking about runs, wickets, overs or players.", { refused: true, source: "ai" }),
      }),
    });
    renderApp("/match/demo");
    const panel = await openAsk();
    await userEvent.type(within(panel).getByRole("textbox", { name: "Question" }), "Who won the toss?");
    await userEvent.click(within(panel).getByRole("button", { name: "Ask" }));
    const text = await within(panel).findByText(/doesn't show that/);
    const card = text.closest("li")!;
    expect(card).toHaveClass("kb-answer--refused");
    expect(card).not.toHaveTextContent("From this game's scorecard");
    expect(within(panel).getByRole("textbox", { name: "Question" })).toHaveValue("");
  });

  it("keeps the question and counts down after a 429", async () => {
    routes({
      "POST /api/matches/demo/ask": () => ({ status: 429, body: { error: "Slow down. You can ask 5 questions a minute.", retryAfter: 1 } }),
    });
    renderApp("/match/demo");
    const panel = await openAsk();
    const box = within(panel).getByRole("textbox", { name: "Question" });
    await userEvent.type(box, "Is Arin Vale out?");
    await userEvent.click(within(panel).getByRole("button", { name: "Ask" }));
    expect(await within(panel).findByRole("alert")).toHaveTextContent(
      "Slow down. You can ask 5 questions a minute. Try again in 1 second.",
    );
    expect(box).toHaveValue("Is Arin Vale out?");
    expect(within(panel).queryAllByRole("listitem")).toHaveLength(0);
    expect(within(panel).getByRole("button", { name: "Ask" })).toBeDisabled();
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Ask" })).toBeEnabled(), { timeout: 2500 });
  });

  it("says so when the server can't be reached", async () => {
    routes({ "POST /api/matches/demo/ask": () => Promise.reject(new TypeError("Failed to fetch")) });
    renderApp("/match/demo");
    const panel = await openAsk();
    await userEvent.click(within(panel).getByRole("button", { name: "How many sixes?" }));
    const text = await within(panel).findByText("Can't reach the server. Check your connection.");
    expect(text.closest("li")).toHaveClass("kb-answer--refused");
  });

  it("keeps the last 5 answers, newest first, across tab switches", async () => {
    let n = 0;
    routes({ "POST /api/matches/demo/ask": () => ({ body: answered(`Answer ${++n}`) }) });
    renderApp("/match/demo");
    let panel = await openAsk();
    for (let i = 0; i < 6; i++) {
      await userEvent.click(within(panel).getByRole("button", { name: "How many sixes?" }));
      await within(panel).findByText(`Answer ${i + 1}`);
    }
    await userEvent.click(screen.getByRole("tab", { name: "Live" }));
    panel = await openAsk();
    const items = within(panel).getAllByRole("listitem");
    expect(items.map((li) => li.querySelector("p:nth-child(2)")!.textContent)).toEqual([
      "Answer 6",
      "Answer 5",
      "Answer 4",
      "Answer 3",
      "Answer 2",
    ]);
  });
});

describe("sourceLine", () => {
  it("says what the answer is from", () => {
    expect(sourceLine(answered("x"))).toBe("From this game's scorecard, after 3.4 overs.");
    expect(sourceLine(answered("x", { asOf: { game: 3, innings: 2, overs: "1.0" } }))).toBe(
      "From this game's scorecard, after 1 over of the chase.",
    );
    expect(sourceLine(answered("x", { asOf: { game: 3, innings: null, overs: null } }))).toBe(
      "From this game's scorecard, before the first ball.",
    );
  });

  it("offers the questions the server answers by code", () => {
    expect(SUGGESTED_QUESTIONS).toEqual(["Who is the top scorer?", "Best bowling figures", "How many sixes?", "What do they need?"]);
  });
});
