import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../src/api/types";
import { setToken } from "../src/auth/tokenStorage";
import { demoMatch, fan, mockApi, renderApp } from "./helpers";
import { FakeWebSocket, makeBalls } from "./live-helpers";

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

const msg = (id: number, name: string, text: string, userId = `u-${name}`): ChatMessage => ({
  type: "chat", id, matchId: "demo", userId, name, text, createdAt: "2026-12-25T14:12:00.000Z",
});

type Routes = Parameters<typeof mockApi>[0];
function routes(extra: Routes = {}) {
  return mockApi({
    "GET /api/auth/me": () => ({ body: { user: fan } }),
    "GET /api/matches/demo/scorecard": () => ({
      body: { match: demoMatch, gameNo: 3, scorecard: { oversPerInnings: 5, innings: [], result: null } },
    }),
    "GET /api/matches/demo/balls?game=3&since=0": () => ({ body: { balls: makeBalls([1], { game: 3 }), hasMore: false } }),
    "GET /api/matches/demo/predictions/me?game=3": () => ({ body: { gameNo: 3, predictions: [] } }),
    "GET /api/matches/demo/chat": () => ({ body: { messages: [msg(1, "Meera", "15 off 8, Hawks can do this")] } }),
    ...extra,
  });
}

async function openChat() {
  await userEvent.click(await screen.findByRole("tab", { name: "Chat" }));
  return screen.findByRole("region", { name: "Fan chat" });
}

describe("chat tab", () => {
  it("shows the chat to signed-out fans with a way to log in", async () => {
    routes();
    renderApp("/match/demo");
    const chat = await openChat();
    expect(await within(chat).findByText("15 off 8, Hawks can do this")).toBeInTheDocument();
    expect(within(chat).getByText("Meera")).toBeInTheDocument();
    expect(within(chat).getByRole("link", { name: "Log in to chat" })).toHaveAttribute("href", "/login");
    expect(within(chat).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("invites the first message when the chat is empty", async () => {
    routes({ "GET /api/matches/demo/chat": () => ({ body: { messages: [] } }) });
    renderApp("/match/demo");
    const chat = await openChat();
    expect(await within(chat).findByRole("heading", { name: "No messages yet" })).toBeInTheDocument();
  });

  it("sends a message, clears the box and shows it as You (once, even when the socket echoes it)", async () => {
    setToken("tok");
    const mine = msg(2, "Asha", "Going 6-10 next over", fan.id);
    const fetchMock = routes({ "POST /api/matches/demo/chat": () => ({ status: 201, body: { message: mine } }) });
    renderApp("/match/demo");
    const chat = await openChat();
    const box = within(chat).getByRole("textbox", { name: "Message" });
    await userEvent.type(box, "Going 6-10 next over");
    await userEvent.click(within(chat).getByRole("button", { name: "Send" }));

    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ text: "Going 6-10 next over" });
    await waitFor(() => expect(box).toHaveValue(""));
    act(() => {
      FakeWebSocket.latest().open();
      FakeWebSocket.latest().emit(mine);
    });
    const log = within(chat).getByRole("log", { name: "Messages" });
    const rows = within(log).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent("You");
    expect(rows[1]).toHaveTextContent("Going 6-10 next over");
  });

  it("shows live messages from other fans", async () => {
    routes();
    renderApp("/match/demo");
    const chat = await openChat();
    await within(chat).findByText("15 off 8, Hawks can do this");
    act(() => {
      FakeWebSocket.latest().open();
      FakeWebSocket.latest().emit(msg(5, "rohan_22", "That yorker!"));
    });
    expect(within(chat).getByText("That yorker!")).toBeInTheDocument();
  });

  it("keeps the text and counts down when sending too fast (429)", async () => {
    setToken("tok");
    routes({
      "POST /api/matches/demo/chat": () => ({
        status: 429,
        body: { error: "Slow down. You can send 5 messages every 10 seconds.", retryAfter: 1 },
      }),
    });
    renderApp("/match/demo");
    const chat = await openChat();
    const box = within(chat).getByRole("textbox", { name: "Message" });
    await userEvent.type(box, "one more");
    await userEvent.click(within(chat).getByRole("button", { name: "Send" }));

    expect(await within(chat).findByRole("alert")).toHaveTextContent(
      "Slow down. You can send 5 messages every 10 seconds. Try again in 1 second.",
    );
    expect(box).toHaveValue("one more");
    expect(within(chat).getByRole("button", { name: "Send" })).toBeDisabled();
    await waitFor(() => expect(within(chat).getByRole("button", { name: "Send" })).toBeEnabled(), { timeout: 2500 });
    expect(within(chat).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the text so it can be edited when moderation blocks it (422)", async () => {
    setToken("tok");
    routes({
      "POST /api/matches/demo/chat": () => ({
        status: 422,
        body: { error: "Not posted. This message breaks the chat rules.", category: "abuse" },
      }),
    });
    renderApp("/match/demo");
    const chat = await openChat();
    const box = within(chat).getByRole("textbox", { name: "Message" });
    await userEvent.type(box, "rude words");
    await userEvent.click(within(chat).getByRole("button", { name: "Send" }));
    expect(await within(chat).findByRole("alert")).toHaveTextContent("Not posted. This message breaks the chat rules.");
    expect(box).toHaveValue("rude words");
    await userEvent.type(box, "!");
    expect(within(chat).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("warns near the 500 character limit", async () => {
    setToken("tok");
    routes();
    renderApp("/match/demo");
    const chat = await openChat();
    const box = within(chat).getByRole("textbox", { name: "Message" });
    expect(box).toHaveAttribute("maxLength", "500");
    await userEvent.click(box);
    await userEvent.paste("x".repeat(460));
    expect(within(chat).getByText("40 characters left")).toBeInTheDocument();
  });

  it("catches up on missed messages after the socket reconnects", async () => {
    const fetchMock = routes({
      "GET /api/matches/demo/chat?after=1": () => ({ body: { messages: [msg(2, "Ravi", "Missed this one")] } }),
    });
    renderApp("/match/demo");
    const chat = await openChat();
    await within(chat).findByText("15 off 8, Hawks can do this");
    act(() => FakeWebSocket.latest().open());
    act(() => FakeWebSocket.latest().serverClose());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), { timeout: 3000 });
    act(() => FakeWebSocket.latest().open());
    expect(await within(chat).findByText("Missed this one")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/matches/demo/chat?after=1")).toBe(true);
  });
});
