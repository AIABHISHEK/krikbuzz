import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderApp } from "./helpers";
import { FakeWebSocket } from "./live-helpers";
import { matchRoutes } from "./match-routes";

/** Stand-in for the browser's speech recognition; tests say what the fan said. */
class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = "";
  interimResults = true;
  maxAlternatives = 0;
  continuous = true;
  started = false;
  aborted = false;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.started = true;
  }
  abort() {
    this.aborted = true;
    this.onerror?.({ error: "aborted" });
    this.onend?.();
  }
  say(text: string) {
    const result = Object.assign([{ transcript: text }], { isFinal: true });
    this.onresult?.({ results: [result] });
    this.onend?.();
  }
}

const spoken: string[] = [];
beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
  FakeRecognition.last = null;
  spoken.length = 0;
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
  vi.stubGlobal("SpeechSynthesisUtterance", class {
    text: string;
    constructor(text: string) {
      this.text = text;
    }
  });
  vi.stubGlobal("speechSynthesis", { cancel: vi.fn(), speak: (u: { text: string }) => spoken.push(u.text) });
});

async function openAsk() {
  await userEvent.click(await screen.findByRole("tab", { name: "Ask" }));
}

describe("voice Ask the match", () => {
  it("asks what the fan said and reads the answer aloud", async () => {
    const fetchMock = matchRoutes({ signedIn: false });
    renderApp("/match/demo");
    await openAsk();
    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    expect(FakeRecognition.last?.started).toBe(true);
    expect(FakeRecognition.last).toMatchObject({ interimResults: false, continuous: false });
    expect(screen.getByRole("status")).toHaveTextContent("Listening. Ask your question.");
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();

    act(() => FakeRecognition.last!.say("who is the top scorer"));
    expect(await screen.findByText("Arin Vale top-scored with 11.")).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([url]) => String(url) === "/api/matches/demo/ask")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ question: "who is the top scorer" });
    expect(screen.getByText("who is the top scorer")).toBeInTheDocument();
    await waitFor(() => expect(spoken).toEqual(["Arin Vale top-scored with 11."]));
    expect(screen.getByRole("button", { name: "Speak" })).toBeInTheDocument();
  });

  it("does not read aloud typed or tapped questions, nor old answers when the tab reopens", async () => {
    matchRoutes({ signedIn: false });
    renderApp("/match/demo");
    await openAsk();
    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    act(() => FakeRecognition.last!.say("top scorer"));
    await waitFor(() => expect(spoken).toHaveLength(1));
    await userEvent.click(screen.getByRole("button", { name: "Who is the top scorer?" }));
    await waitFor(() => expect(screen.getAllByText("Arin Vale top-scored with 11.")).toHaveLength(2));
    await userEvent.click(screen.getByRole("tab", { name: "Live" }));
    await openAsk();
    expect(spoken).toHaveLength(1);
  });

  it("stops listening on Stop, and says why when the microphone is blocked or nothing was heard", async () => {
    matchRoutes({ signedIn: false });
    renderApp("/match/demo");
    await openAsk();
    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(FakeRecognition.last?.aborted).toBe(true);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    act(() => {
      FakeRecognition.last!.onerror?.({ error: "not-allowed" });
      FakeRecognition.last!.onend?.();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Microphone blocked. Allow it in your browser settings to ask by voice.");

    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    act(() => FakeRecognition.last!.onend?.());
    expect(screen.getByRole("alert")).toHaveTextContent("Didn't catch that. Tap Speak and ask again.");
  });

  it("has no Speak button where the browser cannot recognise speech", async () => {
    vi.stubGlobal("webkitSpeechRecognition", undefined);
    matchRoutes({ signedIn: false });
    renderApp("/match/demo");
    await openAsk();
    expect(screen.getByRole("button", { name: "Ask" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Speak" })).not.toBeInTheDocument();
  });
});
