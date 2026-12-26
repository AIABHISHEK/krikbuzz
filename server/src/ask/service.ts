import { AiBudget } from "../ai/budget.js";
import { ballsOfGame, type BallRow } from "../balls/repo.js";
import type { MatchRow } from "../matches/repo.js";
import type { Answerer } from "./answerer.js";
import { matchFacts, type MatchFacts } from "./facts.js";
import { checkAnswer } from "./guard.js";
import { normalizeQuestion, ruleAnswer } from "./rules.js";

export interface AskResult {
  answer: string;
  /** True when the data can't answer (or the AI can't be asked right now). */
  refused: boolean;
  /** "rules": answered by code; "ai": by Gemini, checked by the guard; "none": not answered. */
  source: "rules" | "ai" | "none";
  /** The data the answer is from: the game, and the innings and overs of its latest ball. */
  asOf: { game: number; innings: 1 | 2 | null; overs: string | null };
}

export const REFUSAL = "The match data doesn't show that. Try asking about runs, wickets, overs or players.";
export const UNAVAILABLE = "I can't look that up right now. Try one of the suggested questions.";

export interface AskOptions {
  /** null: rules only (no key). */
  answerer: Answerer | null;
  /** Every player of the match, so the guard can spot a name that is not in the facts. */
  roster: readonly string[];
  /** AI calls per minute for Ask; the key's quota is shared with chat and commentary. */
  aiPerMinute?: number;
  /** Answers kept, per match, game, latest ball and question. */
  cacheSize?: number;
  loadBalls?: (matchId: string, gameNo: number) => Promise<BallRow[]>;
  log?: (message: string) => void;
  now?: () => number;
}

const LOG_EVERY_MS = 60_000;

/**
 * Answers a question about the game on screen. The suggested questions are answered
 * by code; anything else goes to the AI with the game's facts, and its answer is used
 * only if every number and player in it is in those facts. The same question at the
 * same ball is answered once, however many fans ask it.
 */
export class AskService {
  private readonly budget: AiBudget;
  private readonly cache = new Map<string, Promise<AskResult>>();
  private readonly cacheSize: number;
  private readonly loadBalls: (matchId: string, gameNo: number) => Promise<BallRow[]>;
  private readonly log: (message: string) => void;
  private readonly now: () => number;
  private lastWarnAt = -Infinity;

  constructor(private readonly opts: AskOptions) {
    this.now = opts.now ?? Date.now;
    this.budget = new AiBudget(opts.aiPerMinute ?? 4, this.now);
    this.cacheSize = opts.cacheSize ?? 500;
    this.loadBalls = opts.loadBalls ?? ((matchId, gameNo) => ballsOfGame(matchId, gameNo));
    this.log = opts.log ?? ((m) => console.warn(m));
  }

  async ask(match: MatchRow, question: string): Promise<AskResult> {
    const gameNo = match.current_game;
    const balls = await this.loadBalls(match.id, gameNo);
    const facts = matchFacts(
      { title: match.title, teamA: match.team_a, teamB: match.team_b, oversPerInnings: match.overs_per_innings },
      gameNo,
      balls,
    );
    const latest = facts.innings.at(-1);
    const asOf = { game: gameNo, innings: latest?.innings ?? null, overs: latest?.overs ?? null };

    const normalized = normalizeQuestion(question);
    if (!/[a-z]/.test(normalized)) return { answer: REFUSAL, refused: true, source: "rules", asOf };
    const ruled = ruleAnswer(question, facts);
    if (ruled !== null) return { answer: ruled, refused: false, source: "rules", asOf };

    const key = `${match.id}:${gameNo}:${balls.at(-1)?.seq ?? 0}:${normalized}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const pending = this.viaAi(question, facts, asOf);
    this.remember(key, pending);
    const result = await pending;
    // "Can't ask right now" is not an answer: the next fan may get one.
    if (result.source === "none") this.cache.delete(key);
    return result;
  }

  private async viaAi(question: string, facts: MatchFacts, asOf: AskResult["asOf"]): Promise<AskResult> {
    const unavailable: AskResult = { answer: UNAVAILABLE, refused: true, source: "none", asOf };
    const { answerer, roster } = this.opts;
    if (!answerer || !this.budget.take()) return unavailable;

    try {
      const reply = await answerer.answer(question, facts);
      if (reply.status === "refuse") return { answer: REFUSAL, refused: true, source: "ai", asOf };
      const checked = checkAnswer(reply.answer, facts, roster);
      if (checked.ok) return { answer: checked.answer, refused: false, source: "ai", asOf };
      this.warn(`Ask: AI answer rejected (${checked.reason}), refused instead`);
      return { answer: REFUSAL, refused: true, source: "ai", asOf };
    } catch (err) {
      const pause = this.budget.failed(err);
      this.warn(`Ask: AI unavailable (${(err as Error).message})${pause !== null ? `, paused for ${Math.round(pause / 1000)} s` : ""}`);
      return unavailable;
    }
  }

  private remember(key: string, result: Promise<AskResult>) {
    this.cache.set(key, result);
    // Map keeps insertion order: the first key is the oldest.
    while (this.cache.size > this.cacheSize) this.cache.delete(this.cache.keys().next().value!);
  }

  private warn(message: string) {
    const now = this.now();
    if (now - this.lastWarnAt < LOG_EVERY_MS) return;
    this.lastWarnAt = now;
    this.log(message);
  }
}
