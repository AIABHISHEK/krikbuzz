import { describe, expect, it, vi } from "vitest";
import { AiBudget } from "../../src/ai/budget.js";
import { numbersIn, unknownNumber, unknownPerson } from "../../src/ai/grounding.js";
import type { AiAnswer, Answerer } from "../../src/ask/answerer.js";
import { matchFacts, peopleInFacts, type MatchInfo } from "../../src/ask/facts.js";
import { checkAnswer } from "../../src/ask/guard.js";
import { normalizeQuestion, ruleAnswer, SUGGESTED_QUESTIONS } from "../../src/ask/rules.js";
import { AskService, REFUSAL, UNAVAILABLE } from "../../src/ask/service.js";
import type { BallRow } from "../../src/balls/repo.js";
import type { MatchRow } from "../../src/matches/repo.js";
import type { Ball } from "../../src/scoring/types.js";
import { innings } from "../scoring/factory.js";

const INFO: MatchInfo = { title: "Cyclones vs Hawks", teamA: "Cyclones", teamB: "Hawks", oversPerInnings: 2 };
const ROSTER = ["Arin Vale", "Kabir Stone", "Dev Marlow", "Kiran Holt", "Hari Pell", "Bram Kessler", "Eli Varga", "Sami Frost"];

/** Innings 1: Cyclones 14/1 in 2 overs. Innings 2 (optional): Hawks chasing 15. */
function game({ chase = false } = {}): Ball[] {
  const one = innings(1, "Cyclones");
  const p = (batter: string, non_striker: string, bowler: string, rest: Partial<Ball> = {}) =>
    one.add({ batter, non_striker, bowler, ...rest });
  // Over 1 (Kiran Holt): 4, 1, 6, W (Kabir Stone bowled), 0, 1 = 12 runs
  p("Arin Vale", "Kabir Stone", "Kiran Holt", { runs_bat: 4 });
  p("Arin Vale", "Kabir Stone", "Kiran Holt", { runs_bat: 1 });
  p("Kabir Stone", "Arin Vale", "Kiran Holt", { runs_bat: 6 });
  p("Kabir Stone", "Arin Vale", "Kiran Holt", { wicket_kind: "bowled", wicket_player: "Kabir Stone" });
  p("Dev Marlow", "Arin Vale", "Kiran Holt");
  p("Dev Marlow", "Arin Vale", "Kiran Holt", { runs_bat: 1 });
  // Over 2 (Hari Pell): wide, then 0, 1, 0, 0, 0, 0 = 2 runs
  p("Dev Marlow", "Arin Vale", "Hari Pell", { extras_type: "wide", extras_runs: 1 });
  p("Dev Marlow", "Arin Vale", "Hari Pell");
  p("Dev Marlow", "Arin Vale", "Hari Pell", { runs_bat: 1 });
  for (let i = 0; i < 4; i++) p("Arin Vale", "Dev Marlow", "Hari Pell");
  if (!chase) return one.balls;

  const two = innings(2, "Hawks");
  two.add({ batter: "Bram Kessler", non_striker: "Eli Varga", bowler: "Sami Frost", runs_bat: 4 });
  two.add({ batter: "Bram Kessler", non_striker: "Eli Varga", bowler: "Sami Frost", runs_bat: 2 });
  return [...one.balls, ...two.balls].map((b, i) => ({ ...b, seq: i + 1 }));
}

describe("matchFacts", () => {
  it("works out scores, leaders and totals from the balls", () => {
    const f = matchFacts(INFO, 3, game());
    expect(f).toMatchObject({ game: 3, status: "in progress", result: null });
    expect(f.innings[0]).toMatchObject({
      batting_team: "Cyclones",
      bowling_team: "Hawks",
      score: "14/1",
      overs: "2.0",
      fours: 1,
      sixes: 1,
      extras: { total: 1, wides: 1 },
      runs_per_over: [
        { over_number: 1, runs: 12, wickets: 1 },
        { over_number: 2, runs: 2, wickets: 0 },
      ],
      chase: null,
    });
    expect(f.innings[0]!.batters.find((b) => b.name === "Kabir Stone")).toMatchObject({ runs: 6, status: "bowled by Kiran Holt" });
    expect(f.top_scorers).toEqual([{ name: "Kabir Stone", team: "Cyclones", runs: 6, balls: 2 }]);
    expect(f.best_bowling).toEqual([{ name: "Kiran Holt", team: "Hawks", wickets: 1, runs: 12, overs: "1.0" }]);
    expect(f.totals).toEqual({ runs: 14, wickets: 1, fours: 1, sixes: 1, extras: 1 });
  });

  it("adds the chase in the 2nd innings", () => {
    const f = matchFacts(INFO, 3, game({ chase: true }));
    expect(f.innings[1]!.chase).toEqual({ target: 15, runs_needed: 9, balls_left: 10, required_run_rate: 5.4 });
  });

  it("lists every top scorer on a tie", () => {
    const one = innings(1, "Cyclones");
    one.add({ batter: "Arin Vale", non_striker: "Kabir Stone", bowler: "Kiran Holt", runs_bat: 2 });
    one.add({ batter: "Arin Vale", non_striker: "Kabir Stone", bowler: "Kiran Holt", runs_bat: 1 });
    one.add({ batter: "Kabir Stone", non_striker: "Arin Vale", bowler: "Kiran Holt", runs_bat: 3 });
    const f = matchFacts(INFO, 1, one.balls);
    expect(f.top_scorers.map((b) => b.name)).toEqual(["Kabir Stone", "Arin Vale"]);
  });

  it("is empty before the first ball", () => {
    const f = matchFacts(INFO, 1, []);
    expect(f).toMatchObject({ status: "not started", innings: [], top_scorers: [], best_bowling: [] });
  });
});

describe("rules", () => {
  const f = matchFacts(INFO, 3, game());
  const chasing = matchFacts(INFO, 3, game({ chase: true }));

  it("normalizes a question", () => {
    expect(normalizeQuestion("  Who's the TOP scorer?? ")).toBe("who s the top scorer");
  });

  it.each([
    ["Who is the top scorer?", "Kabir Stone, with 6 runs off 2 balls for Cyclones."],
    ["who's the highest scorer", "Kabir Stone, with 6 runs off 2 balls for Cyclones."],
    ["Best bowling figures", "Kiran Holt, 1 for 12 in 1 over for Hawks."],
    ["Who has taken the most wickets?", "Kiran Holt, 1 for 12 in 1 over for Hawks."],
    ["How many sixes?", "1 six in this game: 1 by Cyclones."],
    ["how many fours so far", "1 four in this game: 1 by Cyclones."],
    ["What's the score?", "Cyclones are 14/1 after 2 overs."],
    ["What do they need?", "No target yet: Cyclones are batting first, 14/1 after 2 overs."],
  ])("answers %j by code", (question, answer) => {
    expect(ruleAnswer(question, f)).toBe(answer);
  });

  it("answers the chase", () => {
    expect(ruleAnswer("What do they need?", chasing)).toBe("Hawks need 9 runs off 10 balls to reach 15.");
    expect(ruleAnswer("score", chasing)).toBe("Hawks are 6/0 after 0.2 overs, chasing 15: 9 runs needed off 10 balls.");
    expect(ruleAnswer("How many fours?", chasing)).toBe("2 fours in this game: 1 by Cyclones and 1 by Hawks.");
  });

  it("says so before the first ball", () => {
    const empty = matchFacts(INFO, 1, []);
    for (const q of SUGGESTED_QUESTIONS) expect(ruleAnswer(q, empty)).toBe("This game hasn't started yet.");
  });

  it("answers every suggested question by code", () => {
    for (const q of SUGGESTED_QUESTIONS) expect(ruleAnswer(q, f), q).not.toBeNull();
  });

  it("leaves other questions to the AI", () => {
    expect(ruleAnswer("Who is the top scorer for the Hawks?", f)).toBeNull();
    expect(ruleAnswer("Who won the toss?", f)).toBeNull();
  });
});

describe("grounding", () => {
  const allowed = numbersIn({ score: "15/1", rate: 7.5, overs: "2.3" });

  it("accepts numbers in the facts, as digits, decimals or words", () => {
    expect(unknownNumber("15 for 1 at 7.5, after 2.3 overs; fifteen", allowed)).toBeNull();
    expect(unknownNumber("sixteen", allowed)).toBe("sixteen");
    expect(unknownNumber("15 for one at 7.5 in two overs", allowed)).toBeNull();
  });

  it("rejects a number or decimal that is not in the facts", () => {
    expect(unknownNumber("needs 16", allowed)).toBe("16");
    expect(unknownNumber("rate 7.6", allowed)).toBe("7.6");
  });

  it("rejects a roster player not in the facts", () => {
    expect(unknownPerson("Arin Vale and Dev Marlow", ROSTER, ["Arin Vale"])).toBe("Dev");
    expect(unknownPerson("a stone wall", ROSTER, [])).toBeNull();
  });
});

describe("checkAnswer", () => {
  const f = matchFacts(INFO, 3, game());
  const check = (a: string) => checkAnswer(a, f, ROSTER);

  it("passes an answer that uses only the facts", () => {
    expect(check("Arin Vale is not out, and the Cyclones made 14/1 in 2.0 overs.")).toEqual({
      ok: true,
      answer: "Arin Vale is not out, and the Cyclones made 14/1 in 2.0 overs.",
    });
  });

  it.each([
    ["an invented number", "Arin Vale has scored 23 runs.", "number not in facts: 23"],
    ["a sum the facts do not hold", "Kiran Holt and Hari Pell conceded 17 runs together.", "number not in facts: 17"],
    ["a player who has not played", "Bram Kessler is next in.", "player not in facts: Bram"],
    ["markup", "**Kabir Stone**", "markup or link"],
    ["an empty answer", " ", "empty"],
  ])("rejects %s", (_name, answer, reason) => {
    expect(check(answer)).toEqual({ ok: false, reason });
  });

  it("rejects an answer over 300 characters", () => {
    expect(check("Arin Vale ".repeat(31))).toEqual({ ok: false, reason: "too long" });
  });

  it("knows who is in the facts", () => {
    expect(peopleInFacts(f)).toEqual(expect.arrayContaining(["Arin Vale", "Kabir Stone", "Dev Marlow", "Kiran Holt", "Hari Pell"]));
  });
});

const MATCH: MatchRow = {
  id: "m1", title: INFO.title, team_a: "Cyclones", team_b: "Hawks", status: "live",
  overs_per_innings: 2, current_game: 3, created_at: new Date(0),
};
const rows = (balls: Ball[]): BallRow[] => balls.map((b) => ({ ...b, match_id: "m1", game_no: 3, created_at: new Date(0) }));

function setup(reply: (q: string) => Promise<AiAnswer> = async () => ({ status: "answer", answer: "Arin Vale is not out." }), extra = {}) {
  let balls = rows(game());
  const answer = vi.fn<Answerer["answer"]>((q) => reply(q));
  const log = vi.fn();
  let now = 0;
  const service = new AskService({
    answerer: { answer },
    roster: ROSTER,
    loadBalls: async () => balls,
    log,
    now: () => now,
    ...extra,
  });
  return {
    service,
    answer,
    log,
    ask: (q: string) => service.ask(MATCH, q),
    setBalls: (b: Ball[]) => (balls = rows(b)),
    tick: (ms: number) => (now += ms),
  };
}

describe("AskService", () => {
  const asOf = { game: 3, innings: 1, overs: "2.0" };

  it("answers suggested questions by code, without the AI", async () => {
    const s = setup();
    expect(await s.ask("Who is the top scorer?")).toEqual({
      answer: "Kabir Stone, with 6 runs off 2 balls for Cyclones.",
      refused: false,
      source: "rules",
      asOf,
    });
    expect(s.answer).not.toHaveBeenCalled();
  });

  it("uses the AI answer when it passes the guard", async () => {
    const s = setup();
    expect(await s.ask("Is Arin Vale still batting?")).toEqual({ answer: "Arin Vale is not out.", refused: false, source: "ai", asOf });
  });

  it("refuses when the AI says the data can't answer", async () => {
    const s = setup(async () => ({ status: "refuse", answer: "Not in the data." }));
    expect(await s.ask("Who won the toss?")).toEqual({ answer: REFUSAL, refused: true, source: "ai", asOf });
  });

  it("refuses instead of showing an AI answer with an invented number", async () => {
    const s = setup(async () => ({ status: "answer", answer: "Arin Vale has 23 runs." }));
    expect(await s.ask("How is Arin Vale doing?")).toMatchObject({ answer: REFUSAL, refused: true, source: "ai" });
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining("number not in facts: 23"));
  });

  it("refuses a question with no words without asking anyone", async () => {
    const s = setup();
    expect(await s.ask("???")).toMatchObject({ answer: REFUSAL, refused: true, source: "rules" });
    expect(s.answer).not.toHaveBeenCalled();
  });

  it("answers the same question at the same ball once, even when asked at the same time", async () => {
    const s = setup();
    const [a, b] = await Promise.all([s.ask("Is Arin Vale batting?"), s.ask("is arin vale batting")]);
    expect(a).toEqual(b);
    expect(s.answer).toHaveBeenCalledOnce();

    s.setBalls([...game(), ...game({ chase: true }).slice(-1)]);
    await s.ask("Is Arin Vale batting?");
    expect(s.answer).toHaveBeenCalledTimes(2); // a new ball: asked again
  });

  it("forgets the oldest answers past the cache size", async () => {
    const s = setup(undefined, { cacheSize: 2, aiPerMinute: 10 });
    for (const q of ["Is Arin Vale in?", "Is Dev Marlow in?", "Did Kabir Stone bat?"]) await s.ask(q);
    await s.ask("Is Arin Vale in?");
    expect(s.answer).toHaveBeenCalledTimes(4);
  });

  it("keeps to the AI budget and does not cache a busy reply", async () => {
    const s = setup(undefined, { aiPerMinute: 2 });
    await s.ask("Question one about Arin Vale");
    await s.ask("Question two about Arin Vale");
    expect(await s.ask("Question three about Arin Vale")).toMatchObject({ answer: UNAVAILABLE, refused: true, source: "none" });
    expect(s.answer).toHaveBeenCalledTimes(2);
    expect(await s.ask("Who is the top scorer?")).toMatchObject({ source: "rules", refused: false }); // still answered

    s.tick(60_000);
    expect(await s.ask("Question three about Arin Vale")).toMatchObject({ source: "ai" });
  });

  it("pauses the AI after a 429 until the retry time", async () => {
    const quota = Object.assign(new Error("Please retry in 20s."), { status: 429 });
    const s = setup(async () => Promise.reject(quota));
    expect(await s.ask("Is Arin Vale in?")).toMatchObject({ source: "none" });
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining("paused for 20 s"));
    s.tick(19_000);
    await s.ask("Is Dev Marlow in?");
    expect(s.answer).toHaveBeenCalledOnce();
    s.tick(1_000);
    await s.ask("Is Dev Marlow in?");
    expect(s.answer).toHaveBeenCalledTimes(2);
  });

  it("answers by code only without an AI", async () => {
    const service = new AskService({ answerer: null, roster: ROSTER, loadBalls: async () => rows(game()) });
    expect(await service.ask(MATCH, "Who won the toss?")).toMatchObject({ answer: UNAVAILABLE, source: "none" });
    expect(await service.ask(MATCH, "How many sixes?")).toMatchObject({ source: "rules" });
  });

  it("gives asOf null innings before the first ball", async () => {
    const s = setup();
    s.setBalls([]);
    expect(await s.ask("score")).toEqual({
      answer: "This game hasn't started yet.",
      refused: false,
      source: "rules",
      asOf: { game: 3, innings: null, overs: null },
    });
  });
});

describe("AiBudget", () => {
  it("allows the given calls per minute", () => {
    let now = 0;
    const budget = new AiBudget(2, () => now);
    expect([budget.take(), budget.take(), budget.take()]).toEqual([true, true, false]);
    now = 60_000;
    expect(budget.take()).toBe(true);
  });
});
