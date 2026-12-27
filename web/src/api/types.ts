// Shapes returned by the Krikbuzz API (see the root README's API table).
import type { Ball, Bucket, Scorecard } from "@scoring";

export type Role = "fan" | "admin";

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export type MatchStatus = "scheduled" | "live" | "completed";

export interface Match {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  oversPerInnings: number;
  currentGame: number;
}

/** A ball as the API sends it over REST and the WebSocket. */
export interface BallMessage extends Ball {
  type: "ball";
  match_id: string;
  game_no: number;
  created_at: string;
}

export interface BallsResponse {
  balls: BallMessage[];
  hasMore: boolean;
}

/** One ball's commentary line, over REST and the WebSocket. */
export interface CommentaryMessage {
  type: "commentary";
  matchId: string;
  seq: number;
  text: string;
  /** "ai" (checked against the ball's facts) or "template" (the fallback). */
  source: "ai" | "template";
  createdAt: string;
}

export interface CommentaryResponse {
  commentary: CommentaryMessage[];
  hasMore: boolean;
}

/** POST /api/matches/:id/ask. */
export interface AskResponse {
  answer: string;
  /** The data can't answer this (or the AI can't be asked right now). */
  refused: boolean;
  /** "rules": answered by code; "ai": by the AI, checked against the data; "none": not answered. */
  source: "rules" | "ai" | "none";
  /** The data the answer is from: the game, and the innings and overs of its latest ball. */
  asOf: { game: number; innings: 1 | 2 | null; overs: string | null };
}

export interface ScorecardResponse {
  match: Match;
  gameNo: number;
  scorecard: Scorecard;
}

/** A fan's prediction. `over` starts at 0, like `over_no` in balls. */
export interface Prediction {
  id: string;
  matchId: string;
  gameNo: number;
  innings: 1 | 2;
  over: number;
  bucket: Bucket;
  /** Null until the over is scored. */
  points: number | null;
  createdAt: string;
}

export interface MyPredictionsResponse {
  gameNo: number;
  predictions: Prediction[];
}

export interface LeaderboardRow {
  rank: number;
  name: string;
  points: number;
  predictions: number;
  you: boolean;
}

export interface LeaderboardResponse {
  gameNo: number;
  leaderboard: LeaderboardRow[];
  me: LeaderboardRow | null;
  total: number;
}

/** A fan chat message, over REST and the WebSocket. */
export interface ChatMessage {
  type: "chat";
  id: number;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

/** GET or POST /api/matches/:id/simulate (admins only). */
export interface SimulatorStatus {
  matchId: string;
  /** False when another server runs this match's simulator. */
  leader: boolean;
  paused: boolean;
  /** When a pause ends on its own (ISO time), null when not paused. */
  resumesAt: string | null;
  intervalMs: number;
  gameNo: number;
  innings: 1 | 2 | null;
  score: string | null;
  overs: string | null;
  gameOver: boolean;
}

export type SimulatorCommand =
  | { action: "pause" }
  | { action: "resume" }
  | { action: "restart" }
  | { action: "speed"; intervalMs: number };

/** Sent over the WebSocket (with simulator=1) on connect and whenever an admin changes the simulator. */
export interface SimulatorNotice {
  type: "simulator";
  matchId: string;
  paused: boolean;
  resumesAt: string | null;
  intervalMs: number;
}

/** One finished innings' summary: a line plus exactly 3 highlights (REST and WebSocket with summary=1). */
export interface SummaryMessage {
  type: "summary";
  matchId: string;
  game: number;
  innings: 1 | 2;
  summary: string;
  highlights: [string, string, string];
  source: "ai" | "template";
  createdAt: string;
}

/** GET /api/matches/:id/summaries?game=<n> */
export interface SummariesResponse {
  game: number;
  summaries: SummaryMessage[];
}
