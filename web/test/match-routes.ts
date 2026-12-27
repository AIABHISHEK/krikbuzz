import type { ChatMessage } from "../src/api/types";
import { demoMatch, fan, mockApi } from "./helpers";
import { makeBalls } from "./live-helpers";

export const chatMessage = (id: number, name: string, text: string, userId = `u-${name}`): ChatMessage => ({
  type: "chat", id, matchId: "demo", userId, name, text, createdAt: "2026-12-25T14:12:00.000Z",
});

/** Every request the match page makes, for a signed-in fan (or signed out) watching game 3. */
export function matchRoutes({ signedIn = true, extra = {} }: { signedIn?: boolean; extra?: Parameters<typeof mockApi>[0] } = {}) {
  return mockApi({
    "GET /api/auth/me": () => (signedIn ? { body: { user: fan } } : { status: 401, body: { error: "Unauthorized" } }),
    "GET /api/matches/demo/scorecard": () => ({
      body: { match: demoMatch, gameNo: 3, scorecard: { oversPerInnings: 5, innings: [], result: null } },
    }),
    "GET /api/matches/demo/balls?game=3&since=0": () => ({ body: { balls: makeBalls([1, 4, 0, 6], { game: 3 }), hasMore: false } }),
    "GET /api/matches/demo/commentary?game=3&since=0": () => ({ body: { commentary: [], hasMore: false } }),
    "GET /api/matches/demo/summaries?game=3": () => ({ body: { game: 3, summaries: [] } }),
    "GET /api/matches/demo/predictions/me?game=3": () => ({ body: { gameNo: 3, predictions: [] } }),
    "GET /api/matches/demo/chat": () => ({ body: { messages: [chatMessage(1, "Meera", "Hawks can chase this")] } }),
    "GET /api/matches/demo/leaderboard?game=3": () => ({
      body: { gameNo: 3, leaderboard: [{ rank: 1, name: "Meera", points: 10, predictions: 1, you: false }], me: null, total: 1 },
    }),
    "POST /api/matches/demo/ask": () => ({
      body: { answer: "Arin Vale top-scored with 11.", refused: false, source: "rules", asOf: { game: 3, innings: 1, overs: "0.4" } },
    }),
    ...extra,
  });
}
