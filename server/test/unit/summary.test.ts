import { describe, expect, it } from "vitest";
import { matchFacts } from "../../src/ask/facts.js";
import type { Ball } from "../../src/scoring/index.js";
import { summaryFacts, templateSummary, type SummaryFacts } from "../../src/summary/facts.js";
import { checkSummary } from "../../src/summary/guard.js";
import type { SummaryInput, SummaryMessage } from "../../src/summary/repo.js";
import { SummaryService, type InningsEnd } from "../../src/summary/service.js";
import type { SummaryWriter } from "../../src/summary/writer.js";
import { innings } from "../scoring/factory.js";

const ROSTER = ["Arin Vale", "Kabir Stone", "Dev Marlow", "Kiran Holt", "Hari Pell", "Bram Kessler", "Eli Varga", "Sami Frost"];
const MATCH = { title: "Cyclones vs Hawks", teamA: "Cyclones", teamB: "Hawks", oversPerInnings: 2 };

/** Cyclones 14/1 in 2 overs; then (with chase) Hawks 15/0 in 0.4 overs. */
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
  for (const runs_bat of [4, 6, 4, 1]) two.add({ batter: "Bram Kessler", non_striker: "Eli Varga", bowler: "Sami Frost", runs_bat });
  return [...one.balls, ...two.balls].map((b, i) => ({ ...b, seq: i + 1 }));
}

const factsOf = (inningsNo: 1 | 2, balls = game({ chase: true })) => summaryFacts(matchFacts(MATCH, 4, balls), inningsNo)!;

describe("summaryFacts", () => {
  it("lists the 1st innings' highlights in order of interest, each worded from the facts", () => {
    const f = factsOf(1);
    expect(f).toMatchObject({ innings: 1, batting_team: "Cyclones", score: "14/1", overs: "2.0", target_to_win: 15, chasing: null, result: null });
    expect(f.candidates).toEqual([
      { kind: "top_scorer", text: "Kabir Stone top-scored with 6 off 2 balls." },
      { kind: "best_bowling", text: "Kiran Holt took 1 for 12 in 1 over." },
      { kind: "biggest_over", text: "Over 1 was the biggest: 12 runs and 1 wicket." },
      { kind: "key_wicket", text: "Kabir Stone was out for 6, with the score on 11 after 0.4 overs." },
      { kind: "boundaries", text: "1 four and 1 six." },
      { kind: "extras", text: "1 extra given away, 1 wide among them." },
      { kind: "run_rate", text: "Run rate 7." },
    ]);
    expect(templateSummary(f)).toEqual({
      summary: "Cyclones made 14/1 in 2 overs. Hawks need 15 to win.",
      highlights: ["Kabir Stone top-scored with 6 off 2 balls.", "Kiran Holt took 1 for 12 in 1 over.", "Over 1 was the biggest: 12 runs and 1 wicket."],
    });
  });

  it("gives the result after the 2nd innings, and says when no wicket fell", () => {
    const f = factsOf(2);
    expect(f).toMatchObject({ innings: 2, batting_team: "Hawks", score: "15/0", target_to_win: null, chasing: 15, result: "Hawks won by 10 wickets" });
    expect(f.candidates.map((c) => c.text)).toEqual([
      "Bram Kessler top-scored with 15 off 4 balls, not out.",
      "Hawks lost no wickets.",
      "Over 1 was the biggest: 15 runs.",
      "2 fours and 1 six.",
      "Run rate 22.5.",
    ]);
    expect(templateSummary(f).summary).toBe("Hawks won by 10 wickets. Hawks made 15/0 in 0.4 overs, chasing 15.");
  });

  it("is null for an innings not played", () => {
    expect(summaryFacts(matchFacts(MATCH, 4, game()), 2)).toBeNull();
  });

  it("names the top scorer's wicket as the key one, even when another fell first", () => {
    const one = innings(1, "Cyclones");
    one.add({ batter: "Arin Vale", non_striker: "Kabir Stone", bowler: "Kiran Holt", wicket_kind: "bowled", wicket_player: "Arin Vale" });
    one.add({ batter: "Kabir Stone", non_striker: "Dev Marlow", bowler: "Kiran Holt", runs_bat: 4 });
    one.add({ batter: "Kabir Stone", non_striker: "Dev Marlow", bowler: "Kiran Holt", wicket_kind: "caught", wicket_player: "Kabir Stone" });
    const f = summaryFacts(matchFacts(MATCH, 4, one.balls), 1)!;
    expect(f.candidates.find((c) => c.kind === "key_wicket")?.text).toBe("Kabir Stone was out for 4, with the score on 4 after 0.3 overs.");
  });

  it("always has at least 3 candidates, so the template has 3 highlights", () => {
    const quiet = innings(1, "Cyclones");
    for (let i = 0; i < 12; i++) quiet.add({ batter: "Arin Vale", non_striker: "Kabir Stone", bowler: "Kiran Holt" });
    const f = summaryFacts(matchFacts(MATCH, 4, quiet.balls), 1)!;
    expect(f.candidates.map((c) => c.text)).toEqual(["Cyclones lost no wickets.", "No boundaries were hit.", "Run rate 0."]);
    expect(templateSummary(f).highlights).toHaveLength(3);
  });
});

describe("checkSummary", () => {
  const f = factsOf(1);
  const good = {
    summary: "Cyclones posted 14/1 from their 2 overs, setting Hawks 15 to win.",
    highlights: ["Kabir Stone smashed 6 off just 2 balls.", "Kiran Holt struck once and gave away 12.", "Over 1 brought 12 runs and a wicket."],
  };

  it("accepts a summary grounded in the innings", () => {
    expect(checkSummary(good, f, ROSTER)).toEqual({ ok: true, ...good });
  });

  it("passes every template summary, for both innings", () => {
    for (const inningsNo of [1, 2] as const) {
      const facts = factsOf(inningsNo);
      for (let i = 0; i + 3 <= facts.candidates.length; i++) {
        const highlights = facts.candidates.slice(i, i + 3).map((c) => c.text);
        expect(checkSummary({ summary: templateSummary(facts).summary, highlights }, facts, ROSTER)).toMatchObject({ ok: true });
      }
    }
  });

  it("reads 'a six' as 6, grounded only when the innings had a six", () => {
    const quiet = innings(1, "Cyclones");
    for (let i = 0; i < 12; i++) quiet.add({ batter: "Arin Vale", non_striker: "Kabir Stone", bowler: "Kiran Holt" });
    const noSixes = summaryFacts(matchFacts(MATCH, 4, quiet.balls), 1)!;
    const withSix = { summary: "Arin Vale hit a six.", highlights: noSixes.candidates.map((c) => c.text) };
    expect(checkSummary(withSix, noSixes, ROSTER)).toEqual({ ok: false, reason: "number not in facts: six" });
    // The 2nd innings had a six (and no other 6 in its facts): the shot is grounded.
    const chase = factsOf(2);
    const sixHit = { summary: "Bram Kessler hit a six and 2 fours.", highlights: chase.candidates.slice(0, 3).map((c) => c.text) };
    expect(checkSummary(sixHit, chase, ROSTER)).toMatchObject({ ok: true });
  });

  it.each<[string, Partial<typeof good>, string]>([
    ["a number not in the facts", { summary: "Cyclones made 13/1." }, "number not in facts: 13"],
    ["a number word not in the facts", { highlights: ["Kabir Stone hit three sixes.", ...good.highlights.slice(1)] }, "number not in facts: three"],
    ["a player from the other innings", { highlights: ["Bram Kessler watched on.", ...good.highlights.slice(1)] }, "player not in this innings: Bram"],
    ["two highlights", { highlights: good.highlights.slice(0, 2) }, "2 highlights"],
    ["the same highlight twice", { highlights: [good.highlights[0]!, good.highlights[0]!, good.highlights[2]!] }, "repeated highlight"],
    ["markup", { summary: "**Cyclones** made 14/1." }, "markup or link"],
    ["a long summary", { summary: `Cyclones made 14/1. ${"Great stuff. ".repeat(20)}` }, "summary too long"],
    ["an empty highlight", { highlights: ["", ...good.highlights.slice(1)] }, "empty"],
  ])("refuses %s", (_name, change, reason) => {
    expect(checkSummary({ ...good, ...change }, f, ROSTER)).toEqual({ ok: false, reason });
  });
});

describe("SummaryService", () => {
  const end = (inningsNo: 1 | 2): InningsEnd => ({ matchId: "demo", gameNo: 4, innings: inningsNo });
  const matchRow = {
    id: "demo", title: MATCH.title, team_a: "Cyclones", team_b: "Hawks", status: "live" as const,
    overs_per_innings: 2, current_game: 4, created_at: new Date(),
  };

  function setup(writer: SummaryWriter | null, opts: { aiPerMinute?: number; exists?: boolean } = {}) {
    const stored: SummaryInput[] = [];
    const published: SummaryMessage[] = [];
    const logs: string[] = [];
    const service = new SummaryService({
      writer,
      roster: ROSTER,
      aiPerMinute: opts.aiPerMinute ?? 2,
      publish: (m) => published.push(m),
      store: async (input) => {
        stored.push(input);
        return { type: "summary", ...input, highlights: [...input.highlights] as [string, string, string], createdAt: "2026-12-26T12:00:00.000Z" };
      },
      exists: async () => opts.exists ?? false,
      loadMatch: async () => matchRow,
      loadBalls: async () => game({ chase: true }),
      log: (m) => logs.push(m),
    });
    return { service, stored, published, logs };
  }

  const aiWriter = (calls: SummaryFacts[]): SummaryWriter => ({
    write: async (facts) => {
      calls.push(facts);
      return {
        summary: `${facts.batting_team} finished on ${facts.score}.`,
        highlights: facts.candidates.slice(0, 3).map((c) => `Fact: ${c.text}`),
      };
    },
  });

  it("stores and publishes the AI summary when it passes the guard", async () => {
    const calls: SummaryFacts[] = [];
    const { service, stored, published } = setup(aiWriter(calls));
    service.handle(end(1));
    await service.idle();
    expect(calls).toHaveLength(1);
    expect(stored).toEqual([
      {
        matchId: "demo", game: 4, innings: 1, source: "ai",
        summary: "Cyclones finished on 14/1.",
        highlights: ["Fact: Kabir Stone top-scored with 6 off 2 balls.", "Fact: Kiran Holt took 1 for 12 in 1 over.", "Fact: Over 1 was the biggest: 12 runs and 1 wicket."],
      },
    ]);
    expect(published).toHaveLength(1);
  });

  it("uses the template when the AI summary invents a number", async () => {
    const { service, stored, logs } = setup({
      write: async () => ({ summary: "Cyclones made 99/1.", highlights: ["a one", "a two", "a three"] }),
    });
    service.handle(end(1));
    await service.idle();
    expect(stored[0]).toMatchObject({ source: "template", summary: "Cyclones made 14/1 in 2 overs. Hawks need 15 to win." });
    expect(logs[0]).toMatch(/refused \(number not in facts: 99\)/);
  });

  it("uses the template after an AI error, and pauses the AI after a 429", async () => {
    let calls = 0;
    const { service, stored } = setup({
      write: async () => {
        calls += 1;
        throw Object.assign(new Error("quota"), { status: 429 });
      },
    });
    service.handle(end(1));
    await service.idle();
    service.handle(end(2));
    await service.idle();
    expect(stored.map((s) => s.source)).toEqual(["template", "template"]);
    expect(calls).toBe(1);
  });

  it("uses templates without a writer, and once the budget is spent", async () => {
    expect((await run(setup(null))).map((s) => s.source)).toEqual(["template", "template"]);
    const calls: SummaryFacts[] = [];
    expect((await run(setup(aiWriter(calls), { aiPerMinute: 1 }))).map((s) => s.source)).toEqual(["ai", "template"]);

    async function run(s: ReturnType<typeof setup>) {
      s.service.handle(end(1));
      await s.service.idle();
      s.service.handle(end(2));
      await s.service.idle();
      return s.stored;
    }
  });

  it("writes nothing for an innings that already has a summary", async () => {
    const calls: SummaryFacts[] = [];
    const { service, stored, published } = setup(aiWriter(calls), { exists: true });
    service.handle(end(1));
    await service.idle();
    expect([calls, stored, published]).toEqual([[], [], []]);
  });
});
