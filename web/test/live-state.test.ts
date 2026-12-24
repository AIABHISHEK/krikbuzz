import { describe, expect, it } from "vitest";
import { initialLiveState, liveReducer, type LiveState } from "../src/live/state";
import { demoMatch } from "./helpers";
import { makeBalls } from "./live-helpers";

const seqs = (s: LiveState) => s.balls.map((b) => b.seq);

describe("liveReducer", () => {
  it("merges REST and live balls by seq, keeping each once and in order", () => {
    const [b1, b2, b3, b4] = makeBalls([1, 0, 4, 2], { game: 3 });
    let s = liveReducer(initialLiveState, { type: "match", match: demoMatch, gameNo: 3 });
    s = liveReducer(s, { type: "ball", ball: b4! }); // live ball first
    s = liveReducer(s, { type: "gameBalls", gameNo: 3, balls: [b1!, b2!, b3!] });
    s = liveReducer(s, { type: "ball", ball: b3! }); // duplicate
    expect(seqs(s)).toEqual([1, 2, 3, 4]);
    expect(s.lastSeq).toBe(4);
    expect(s.loadGame).toBeNull();
  });

  it("keeps live balls that arrive before the match has loaded", () => {
    const [b1, b2] = makeBalls([1, 2], { game: 3 });
    let s = liveReducer(initialLiveState, { type: "ball", ball: b2! });
    s = liveReducer(s, { type: "ball", ball: b2! });
    expect(s.pending).toHaveLength(1);
    s = liveReducer(s, { type: "match", match: demoMatch, gameNo: 3 });
    s = liveReducer(s, { type: "gameBalls", gameNo: 3, balls: [b1!] });
    expect(seqs(s)).toEqual([1, 2]);
  });

  it("switches to a newer game when its first ball arrives and asks to load it", () => {
    const old = makeBalls([1, 1], { game: 3 });
    const [next] = makeBalls([4], { game: 4, startSeq: 3 });
    let s = liveReducer(initialLiveState, { type: "match", match: demoMatch, gameNo: 3 });
    s = liveReducer(s, { type: "gameBalls", gameNo: 3, balls: old });
    s = liveReducer(s, { type: "ball", ball: next! });
    expect(s.gameNo).toBe(4);
    expect(seqs(s)).toEqual([3]);
    expect(s.loadGame).toBe(4);
  });

  it("uses the newest game when a pending live ball is newer than the REST answer", () => {
    const [next] = makeBalls([1], { game: 4, startSeq: 9 });
    let s = liveReducer(initialLiveState, { type: "ball", ball: next! });
    s = liveReducer(s, { type: "match", match: demoMatch, gameNo: 3 });
    expect(s.gameNo).toBe(4);
    expect(seqs(s)).toEqual([9]);
    expect(s.loadGame).toBe(4);
  });

  it("drops a slow load for a game it has moved past, and old-game live balls", () => {
    const [next] = makeBalls([1], { game: 4, startSeq: 9 });
    const old = makeBalls([2, 2], { game: 3 });
    let s = liveReducer(initialLiveState, { type: "match", match: demoMatch, gameNo: 3 });
    s = liveReducer(s, { type: "ball", ball: next! });
    s = liveReducer(s, { type: "gameBalls", gameNo: 3, balls: old });
    s = liveReducer(s, { type: "ball", ball: old[0]! });
    expect(s.gameNo).toBe(4);
    expect(seqs(s)).toEqual([9]);
    expect(s.loadGame).toBe(4);
  });
});
