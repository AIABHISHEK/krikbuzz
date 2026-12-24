import type { BallMessage } from "../src/api/types";

/** Stand-in for the browser WebSocket: tests open it, push messages and close it. */
export class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  closedByClient = false;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  readonly url: string;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  static latest(): FakeWebSocket {
    const ws = FakeWebSocket.instances.at(-1);
    if (!ws) throw new Error("No WebSocket was opened");
    return ws;
  }

  static reset() {
    FakeWebSocket.instances = [];
  }

  get since(): string | null {
    return new URL(this.url).searchParams.get("since");
  }

  close() {
    this.closedByClient = true;
    this.readyState = FakeWebSocket.CLOSED;
  }

  // Test controls
  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.(new Event("open"));
  }
  emit(message: unknown) {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
  serverClose() {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.(new CloseEvent("close", { code: 1006 }));
  }
}

/**
 * Balls for one innings of a game, numbered like the simulator: over_no, ball_in_over,
 * seq from `startSeq`. `runs` gives runs off the bat per legal ball.
 */
export function makeBalls(
  runs: readonly number[],
  { game = 1, startSeq = 1, innings = 1 as 1 | 2, team = "Coastal Cyclones" } = {},
): BallMessage[] {
  return runs.map((r, i) => ({
    type: "ball",
    match_id: "demo",
    game_no: game,
    seq: startSeq + i,
    innings,
    over_no: Math.floor(i / 6),
    ball_in_over: i % 6,
    batting_team: team,
    batter: "Arin Vale",
    non_striker: "Kabir Stone",
    bowler: "Kiran Holt",
    runs_bat: r,
    extras_type: null,
    extras_runs: 0,
    is_legal: true,
    wicket_kind: null,
    wicket_player: null,
    created_at: "2026-12-24T10:00:00.000Z",
  }));
}
