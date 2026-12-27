import type { BallMessage, Match } from "../api/types";

export type Connection = "connecting" | "open" | "reconnecting";

/**
 * Live match state, fed by two sources: the REST load (match and the current game's
 * stored balls) and the WebSocket (live balls). Both are merged by seq, so a ball that
 * arrives twice is kept once, and order is always seq order.
 */
export interface LiveState {
  match: Match | null;
  /** The game on screen; null until the match has loaded. */
  gameNo: number | null;
  /** Balls of the game on screen, in seq order. */
  balls: BallMessage[];
  /** Live balls that arrived before the match loaded. */
  pending: BallMessage[];
  /** Highest seq seen from either source: the reconnect point. */
  lastSeq: number;
  /** A game whose stored balls still have to be loaded over REST. */
  loadGame: number | null;
  connection: Connection;
  /** Set while the screen shows the game saved for offline use, not one loaded from the server. */
  restoredAt: string | null;
  /** Reloading from the server after showing saved data: keep the saved game on screen meanwhile. */
  refreshing: boolean;
}

export const initialLiveState: LiveState = {
  match: null,
  gameNo: null,
  balls: [],
  pending: [],
  lastSeq: 0,
  loadGame: null,
  connection: "connecting",
  restoredAt: null,
  refreshing: false,
};

export type LiveAction =
  | { type: "match"; match: Match; gameNo: number }
  | { type: "gameBalls"; gameNo: number; balls: BallMessage[] }
  | { type: "ball"; ball: BallMessage }
  | { type: "connection"; connection: Connection }
  | { type: "restore"; match: Match; gameNo: number; balls: BallMessage[]; savedAt: string };

/** Union by seq, in seq order. */
function merge(a: readonly BallMessage[], b: readonly BallMessage[]): BallMessage[] {
  const last = a.at(-1);
  // Fast path for the common case: one newer live ball.
  if (b.length === 1 && (!last || b[0]!.seq > last.seq)) return [...a, b[0]!];
  const bySeq = new Map<number, BallMessage>();
  for (const ball of a) bySeq.set(ball.seq, ball);
  for (const ball of b) bySeq.set(ball.seq, ball);
  return [...bySeq.values()].sort((x, y) => x.seq - y.seq);
}

const maxSeq = (balls: readonly BallMessage[], start: number) => balls.reduce((m, b) => Math.max(m, b.seq), start);

export function liveReducer(state: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case "connection":
      return state.connection === action.connection ? state : { ...state, connection: action.connection };

    case "match": {
      // A live ball may already be from a newer game than the one the REST call saw.
      const gameNo = Math.max(action.gameNo, state.gameNo ?? 0, ...state.pending.map((b) => b.game_no));
      const sameGame = (b: BallMessage) => b.game_no === gameNo;
      return {
        ...state,
        match: action.match,
        gameNo,
        balls: merge(state.balls.filter(sameGame), state.pending.filter(sameGame)),
        pending: [],
        loadGame: gameNo,
        restoredAt: null,
        refreshing: state.restoredAt !== null && state.gameNo === gameNo,
      };
    }

    case "restore": {
      // Only while nothing came from the server: saved data never replaces live data.
      if (state.gameNo !== null) return state;
      const sameGame = (b: BallMessage) => b.game_no === action.gameNo;
      const balls = merge(action.balls.filter(sameGame), state.pending.filter(sameGame));
      return {
        ...state,
        match: action.match,
        gameNo: action.gameNo,
        balls,
        pending: [],
        lastSeq: maxSeq(balls, state.lastSeq),
        loadGame: null,
        restoredAt: action.savedAt,
      };
    }

    case "gameBalls": {
      const loadGame = state.loadGame === action.gameNo ? null : state.loadGame;
      // A slow load for a game we already moved past is dropped.
      if (action.gameNo !== state.gameNo) return { ...state, loadGame, refreshing: false };
      return {
        ...state,
        balls: merge(state.balls, action.balls),
        lastSeq: maxSeq(action.balls, state.lastSeq),
        loadGame,
        refreshing: false,
      };
    }

    case "ball": {
      const { ball } = action;
      const lastSeq = Math.max(state.lastSeq, ball.seq);
      if (state.gameNo === null) {
        if (state.pending.some((b) => b.seq === ball.seq)) return { ...state, lastSeq };
        return { ...state, pending: [...state.pending, ball], lastSeq };
      }
      if (ball.game_no < state.gameNo) return { ...state, lastSeq };
      if (ball.game_no > state.gameNo) {
        // A new game started: show it, and load any of its balls this client missed.
        return { ...state, gameNo: ball.game_no, balls: [ball], lastSeq, loadGame: ball.game_no };
      }
      if (state.balls.some((b) => b.seq === ball.seq)) return lastSeq === state.lastSeq ? state : { ...state, lastSeq };
      return { ...state, balls: merge(state.balls, [ball]), lastSeq };
    }
  }
}
