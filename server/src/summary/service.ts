import { AiBudget } from "../ai/budget.js";
import { matchFacts } from "../ask/facts.js";
import { ballsOfGame } from "../balls/repo.js";
import { findMatch, type MatchRow } from "../matches/repo.js";
import type { Ball } from "../scoring/index.js";
import { summaryFacts, templateSummary, type SummaryFacts } from "./facts.js";
import { checkSummary } from "./guard.js";
import { hasSummary, insertSummary, type SummaryInput, type SummaryMessage, type SummarySource } from "./repo.js";
import type { SummaryWriter } from "./writer.js";

export interface InningsEnd {
  matchId: string;
  gameNo: number;
  innings: 1 | 2;
}

export interface SummaryOptions {
  /** null: template summaries only. */
  writer: SummaryWriter | null;
  /** Every player of the match, so the guard can spot a name not in the innings. */
  roster: readonly string[];
  publish: (message: SummaryMessage) => void;
  /** Two summaries a game, so 2 calls a minute is plenty. */
  aiPerMinute?: number;
  store?: (input: SummaryInput) => Promise<SummaryMessage | null>;
  exists?: (matchId: string, gameNo: number, innings: 1 | 2) => Promise<boolean>;
  loadMatch?: (matchId: string) => Promise<MatchRow | null>;
  loadBalls?: (matchId: string, gameNo: number) => Promise<Ball[]>;
  log?: (message: string) => void;
  now?: () => number;
}

/**
 * Writes the summary of each innings once it ends, after its last ball has gone out:
 * `handle` returns at once. The AI summary is used only if it passes the guard;
 * otherwise, or if the AI is off, busy or failing, the template summary is stored.
 */
export class SummaryService {
  private readonly jobs = new Set<Promise<void>>();
  private readonly budget: AiBudget;
  private readonly store: NonNullable<SummaryOptions["store"]>;
  private readonly exists: NonNullable<SummaryOptions["exists"]>;
  private readonly loadMatch: NonNullable<SummaryOptions["loadMatch"]>;
  private readonly loadBalls: NonNullable<SummaryOptions["loadBalls"]>;
  private readonly log: (message: string) => void;

  constructor(private readonly opts: SummaryOptions) {
    this.budget = new AiBudget(opts.aiPerMinute ?? 2, opts.now ?? Date.now);
    this.store = opts.store ?? insertSummary;
    this.exists = opts.exists ?? hasSummary;
    this.loadMatch = opts.loadMatch ?? findMatch;
    this.loadBalls = opts.loadBalls ?? ((matchId, gameNo) => ballsOfGame(matchId, gameNo));
    this.log = opts.log ?? ((m) => console.warn(m));
  }

  handle(end: InningsEnd): void {
    const job = this.summarize(end)
      .catch((err: unknown) =>
        this.log(`Summary of ${end.matchId} game ${end.gameNo} innings ${end.innings} not saved: ${(err as Error).message}`),
      )
      .finally(() => this.jobs.delete(job));
    this.jobs.add(job);
  }

  /** Resolves when every started summary is saved (for shutdown and tests). */
  async idle(): Promise<void> {
    while (this.jobs.size > 0) await Promise.all([...this.jobs]);
  }

  private async summarize(end: InningsEnd): Promise<void> {
    // Already written (e.g. a new leader catching up): no second AI call.
    if (await this.exists(end.matchId, end.gameNo, end.innings)) return;
    const match = await this.loadMatch(end.matchId);
    if (!match) return;
    const balls = await this.loadBalls(end.matchId, end.gameNo);
    const all = matchFacts(
      { title: match.title, teamA: match.team_a, teamB: match.team_b, oversPerInnings: match.overs_per_innings },
      end.gameNo,
      balls,
    );
    const facts = summaryFacts(all, end.innings);
    if (!facts) return;
    const written = await this.write(facts);
    const message = await this.store({ matchId: end.matchId, game: end.gameNo, innings: end.innings, ...written });
    if (message) this.opts.publish(message);
  }

  private async write(facts: SummaryFacts): Promise<{ summary: string; highlights: [string, string, string]; source: SummarySource }> {
    const template = { ...templateSummary(facts), source: "template" as const };
    const { writer } = this.opts;
    if (!writer || !this.budget.take()) return template;
    try {
      const checked = checkSummary(await writer.write(facts), facts, this.opts.roster);
      if (!checked.ok) {
        this.log(`AI summary refused (${checked.reason}); using the template`);
        return template;
      }
      return { summary: checked.summary, highlights: checked.highlights, source: "ai" };
    } catch (err) {
      const pauseMs = this.budget.failed(err);
      this.log(`AI summary failed (${(err as Error).message})${pauseMs ? `, paused for ${Math.round(pauseMs / 1000)} s` : ""}; using the template`);
      return template;
    }
  }
}
