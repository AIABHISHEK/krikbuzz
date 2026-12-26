import { describe, expect, it, vi } from "vitest";
import { factsFor, type ScoreAfter } from "../../src/commentary/facts.js";
import { checkLine, MAX_LINE_LENGTH } from "../../src/commentary/guard.js";
import type { CommentaryMessage, CommentarySource } from "../../src/commentary/repo.js";
import { pauseAfter } from "../../src/ai/budget.js";
import { CommentaryService, isBigBall } from "../../src/commentary/service.js";
import { templateLine } from "../../src/commentary/templates.js";
import type { CommentaryWriter } from "../../src/commentary/writer.js";
import type { Ball, WicketKind } from "../../src/scoring/types.js";
import { DEMO_TEAMS } from "../../src/simulator/teams.js";

const ROSTER = DEMO_TEAMS.flatMap((t) => t.players);

function ball(partial: Partial<Ball> = {}): Ball & { match_id: string } {
  return {
    match_id: "m1",
    seq: 17,
    innings: 1,
    over_no: 2,
    ball_in_over: 3,
    batting_team: "Coastal Cyclones",
    batter: "Arin Vale",
    non_striker: "Kabir Stone",
    bowler: "Kiran Holt",
    runs_bat: 0,
    extras_type: null,
    extras_runs: 0,
    is_legal: true,
    wicket_kind: null,
    wicket_player: null,
    ...partial,
  };
}

const score = (partial: Partial<ScoreAfter> = {}): ScoreAfter => ({
  runs: 23,
  wickets: 1,
  legalBalls: 16,
  target: null,
  oversPerInnings: 5,
  ...partial,
});

describe("factsFor", () => {
  it("states the ball and the score after it, nothing more", () => {
    expect(factsFor(ball({ runs_bat: 4 }), score({ runs: 27 }))).toEqual({
      over: "2.4",
      innings: 1,
      batting_team: "Coastal Cyclones",
      bowler: "Kiran Holt",
      batter: "Arin Vale",
      non_striker: "Kabir Stone",
      runs_off_bat: 4,
      extras: null,
      total_runs_this_ball: 4,
      wicket: null,
      score_after_ball: "27/1",
      chase: null,
    });
  });

  it("adds the chase in the 2nd innings and names who is out", () => {
    const facts = factsFor(
      ball({ innings: 2, wicket_kind: "run out", wicket_player: "Kabir Stone" }),
      score({ runs: 30, wickets: 3, legalBalls: 20, target: 41 }),
    );
    expect(facts.chase).toEqual({ target: 41, runs_needed: 11, balls_left: 10 });
    expect(facts.wicket).toEqual({ kind: "run out", player_out: "Kabir Stone" });
  });
});

describe("checkLine (the guard)", () => {
  const facts = factsFor(ball({ runs_bat: 4 }), score({ runs: 27 }));
  const check = (line: string) => checkLine(line, facts, ROSTER);

  it("passes a line that uses only the facts", () => {
    expect(check("FOUR! Arin Vale punishes Kiran Holt, and the Cyclones move to 27/1 in over 2.4.")).toEqual({
      ok: true,
      line: "FOUR! Arin Vale punishes Kiran Holt, and the Cyclones move to 27/1 in over 2.4.",
    });
    expect(check("Four more for Vale!").ok).toBe(true);
  });

  it("strips wrapping quotes", () => {
    expect(check('"Vale hits a four!"')).toEqual({ ok: true, line: "Vale hits a four!" });
  });

  it.each([
    ["a number not in the facts", "Vale has 38 now after that four.", "number not in facts: 38"],
    ["a number word not in the facts", "That is the seventh four of the innings.", "number not in facts: seventh"],
    ["a decimal that is not the over", "Four at 4.5, Vale is flying.", "number not in facts: 4.5"],
    ["a stat claim", "Four! Vale moves towards his half-century.", "stat claim: half-century"],
    ["history", "Four again for Vale.", "stat claim: again"],
    ["an over count (overs start at 0)", "Vale hits four in the second over.", "counts overs: second over"],
    ["an over count in digits", "Four for Vale in the 3rd over.", "counts overs: 3rd over"],
    ["a player not in this ball", "Four! Dev Marlow applauds from the other end.", "player not in this ball: Dev"],
    ["two lines", "Four!\nVale again.", "more than one line"],
    ["markup", "**Four!** Vale.", "markup or link"],
    ["an empty line", "  ", "empty"],
  ])("rejects %s", (_name, line, reason) => {
    expect(check(line)).toEqual({ ok: false, reason });
  });

  it("rejects a line over the length limit", () => {
    const exact = `Four! ${"o".repeat(MAX_LINE_LENGTH - 7)}!`;
    expect(exact).toHaveLength(MAX_LINE_LENGTH);
    expect(check(exact).ok).toBe(true);
    expect(check(`${exact}!`)).toEqual({ ok: false, reason: "too long" });
  });
});

describe("templateLine", () => {
  const kinds: WicketKind[] = ["bowled", "caught", "lbw", "stumped", "hit wicket", "run out"];
  const outcomes: Partial<Ball>[] = [
    ...[0, 1, 2, 3, 4, 6].map((runs_bat) => ({ runs_bat })),
    { extras_type: "wide", extras_runs: 1, is_legal: false },
    { extras_type: "wide", extras_runs: 5, is_legal: false },
    { extras_type: "noball", extras_runs: 1, is_legal: false },
    { extras_type: "noball", extras_runs: 1, runs_bat: 4, is_legal: false },
    { extras_type: "bye", extras_runs: 1 },
    { extras_type: "bye", extras_runs: 2 },
    { extras_type: "legbye", extras_runs: 1 },
    { extras_type: "legbye", extras_runs: 4 },
    ...kinds.map((wicket_kind) => ({ wicket_kind, wicket_player: "Arin Vale" })),
    { wicket_kind: "run out", wicket_player: "Kabir Stone", runs_bat: 1 },
  ];

  it("writes a line for every outcome that itself passes the guard", () => {
    for (const outcome of outcomes) {
      for (const seq of [1, 2, 3]) {
        for (const s of [score(), score({ target: 41, runs: 21, legalBalls: 22 }), score({ target: 41, runs: 41 })]) {
          const facts = factsFor(ball({ ...outcome, seq }), s);
          const line = templateLine(facts, seq);
          expect(checkLine(line, facts, ROSTER), `${JSON.stringify(outcome)} -> ${line}`).toMatchObject({ ok: true });
        }
      }
    }
  });

  it("names who is out and gives the score on a wicket", () => {
    const facts = factsFor(ball({ wicket_kind: "bowled", wicket_player: "Arin Vale" }), score({ wickets: 2 }));
    expect(templateLine(facts, 1)).toBe("OUT! Kiran Holt bowls Arin Vale. Coastal Cyclones 23/2.");
  });

  it("says when the chase is won", () => {
    const facts = factsFor(ball({ innings: 2, runs_bat: 6 }), score({ runs: 41, target: 41 }));
    expect(templateLine(facts, 0)).toBe("SIX! Arin Vale clears the rope. Coastal Cyclones have won it.");
  });

  it("adds the score, and in a chase what is still needed, instead of repeating the outcome", () => {
    expect(templateLine(factsFor(ball(), score()), 0)).toBe("Dot ball. Coastal Cyclones 23/1.");
    const chase = factsFor(ball({ innings: 2, runs_bat: 2 }), score({ runs: 21, wickets: 3, legalBalls: 22, target: 41 }));
    expect(templateLine(chase, 1)).toBe("Arin Vale takes 2 runs. Coastal Cyclones 21/3, 20 runs needed off 8 balls.");
    const lastBall = factsFor(ball({ innings: 2 }), score({ runs: 39, legalBalls: 29, target: 41 }));
    expect(templateLine(lastBall, 0)).toBe("Dot ball. Coastal Cyclones 39/1, 2 runs needed off 1 ball.");
  });
});

/** A writer the test controls: each call waits until the test resolves or rejects it. */
function controlledWriter() {
  const calls: { resolve: (line: string) => void; reject: (err: Error) => void }[] = [];
  const writer: CommentaryWriter = {
    write: () => new Promise<string>((resolve, reject) => calls.push({ resolve, reject })),
  };
  return { writer, calls };
}

function setup(writer: CommentaryWriter | null, maxInFlight = 2) {
  const stored: { seq: number; text: string; source: CommentarySource }[] = [];
  const published: CommentaryMessage[] = [];
  const log = vi.fn();
  const store = vi.fn(async (matchId: string, seq: number, text: string, source: CommentarySource) => {
    if (stored.some((s) => s.seq === seq)) return null;
    stored.push({ seq, text, source });
    return { type: "commentary" as const, matchId, seq, text, source, createdAt: new Date(0).toISOString() };
  });
  const service = new CommentaryService({
    writer,
    roster: ROSTER,
    maxInFlight,
    store,
    log,
    publish: (m) => published.push(m),
  });
  return { service, stored, published, log, store };
}

describe("CommentaryService", () => {
  it("uses the AI line when it passes the guard", async () => {
    const { writer, calls } = controlledWriter();
    const { service, published } = setup(writer);
    service.handle(ball({ runs_bat: 4 }), score({ runs: 27 }));
    calls[0]!.resolve("FOUR! Arin Vale takes Kiran Holt for 4.");
    await service.idle();
    expect(published).toEqual([expect.objectContaining({ seq: 17, text: "FOUR! Arin Vale takes Kiran Holt for 4.", source: "ai" })]);
  });

  it("returns at once and stores nothing until the line is ready", async () => {
    const { writer, calls } = controlledWriter();
    const { service, store } = setup(writer);
    service.handle(ball(), score());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(store).not.toHaveBeenCalled();
    calls[0]!.resolve("Kiran Holt to Arin Vale, no run.");
    await service.idle();
    expect(store).toHaveBeenCalledOnce();
  });

  it("falls back to the template when the AI line invents a number", async () => {
    const { writer, calls } = controlledWriter();
    const { service, published, log } = setup(writer);
    service.handle(ball({ runs_bat: 4 }), score({ runs: 27 }));
    calls[0]!.resolve("Vale's 9th four of the day!");
    await service.idle();
    expect(published[0]).toMatchObject({ source: "template", text: expect.stringContaining("FOUR!") });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("number not in facts"));
  });

  it("falls back to the template when the AI fails", async () => {
    const { writer, calls } = controlledWriter();
    const { service, published } = setup(writer);
    service.handle(ball(), score());
    calls[0]!.reject(new Error("quota exceeded"));
    await service.idle();
    expect(published[0]).toMatchObject({ source: "template" });
  });

  it("uses templates only without a writer", async () => {
    const { service, published } = setup(null);
    service.handle(ball({ seq: 1 }), score());
    service.handle(ball({ seq: 2, runs_bat: 6 }), score());
    await service.idle();
    expect(published.map((m) => [m.seq, m.source])).toEqual([
      [1, "template"],
      [2, "template"],
    ]);
  });

  it("gives the template at once to a ball that finds every AI call busy", async () => {
    const { writer, calls } = controlledWriter();
    const { service, published } = setup(writer, 2);
    for (const seq of [1, 2, 3]) service.handle(ball({ seq }), score());
    expect(calls).toHaveLength(2);
    await vi.waitFor(() => expect(published.map((m) => m.seq)).toEqual([3]));
    expect(published[0]!.source).toBe("template");

    calls[0]!.resolve("Kiran Holt to Arin Vale, no run.");
    calls[1]!.resolve("Kiran Holt beats Arin Vale.");
    await service.idle();
    expect(published.map((m) => [m.seq, m.source])).toEqual([
      [3, "template"],
      [1, "ai"],
      [2, "ai"],
    ]);

    // Slots free again: the next ball goes to the AI.
    service.handle(ball({ seq: 4 }), score());
    expect(calls).toHaveLength(3);
    calls[2]!.resolve("Dot ball from Kiran Holt.");
    await service.idle();
  });

  it("does not publish a line for a ball that already has one", async () => {
    const { service, published } = setup(null);
    service.handle(ball({ seq: 5 }), score());
    service.handle(ball({ seq: 5 }), score());
    await service.idle();
    expect(published).toHaveLength(1);
  });

  it("logs a failed save and carries on", async () => {
    const { service, published, log, store } = setup(null);
    store.mockRejectedValueOnce(new Error("db down"));
    service.handle(ball({ seq: 1 }), score());
    service.handle(ball({ seq: 2 }), score());
    await service.idle();
    expect(log).toHaveBeenCalledWith("Commentary for ball 1 not saved: db down");
    expect(published.map((m) => m.seq)).toEqual([2]);
  });

  it("warns at most once a minute while the AI keeps failing", async () => {
    let now = 0;
    const log = vi.fn();
    const service = new CommentaryService({
      writer: { write: async () => Promise.reject(new Error("down")) },
      roster: ROSTER,
      store: async (matchId, seq, text, source) => ({ type: "commentary", matchId, seq, text, source, createdAt: "" }),
      publish: () => {},
      log,
      now: () => now,
    });
    for (const seq of [1, 2, 3]) {
      service.handle(ball({ seq }), score());
      await service.idle();
      now += 10_000;
    }
    expect(log).toHaveBeenCalledTimes(1);
    now = 70_000;
    service.handle(ball({ seq: 4 }), score());
    await service.idle();
    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenLastCalledWith("Commentary: AI unavailable (down), template line used; 2 more since the last warning");
  });

  it("keeps to the AI budget: big balls may use all of it, other balls half", async () => {
    let now = 0;
    const write = vi.fn(async (facts: { batter: string }) => `${facts.batter}!`);
    const service = new CommentaryService({
      writer: { write },
      roster: ROSTER,
      aiPerMinute: 4,
      store: async (matchId, seq, text, source) => ({ type: "commentary", matchId, seq, text, source, createdAt: "" }),
      publish: () => {},
      log: () => {},
      now: () => now,
    });
    const run = async (partial: Partial<Ball>) => {
      service.handle(ball(partial), score());
      await service.idle();
    };
    for (let seq = 1; seq <= 3; seq++) await run({ seq, runs_bat: 1 });
    expect(write).toHaveBeenCalledTimes(2); // small balls: half of 4
    await run({ seq: 4, runs_bat: 4 });
    await run({ seq: 5, wicket_kind: "bowled", wicket_player: "Arin Vale" });
    await run({ seq: 6, runs_bat: 6 });
    expect(write).toHaveBeenCalledTimes(4); // big balls fill the rest, then templates

    now = 60_000; // the minute has passed
    await run({ seq: 7, runs_bat: 1 });
    expect(write).toHaveBeenCalledTimes(5);
  });

  it("stops calling the AI until Google's retry time after a 429", async () => {
    let now = 0;
    const quota = Object.assign(new Error("Rate limit exceeded. Please retry in 30s."), { status: 429 });
    const write = vi.fn<CommentaryWriter["write"]>().mockRejectedValueOnce(quota).mockResolvedValue("Dot ball from Kiran Holt.");
    const published: CommentaryMessage[] = [];
    const log = vi.fn();
    const service = new CommentaryService({
      writer: { write },
      roster: ROSTER,
      store: async (matchId, seq, text, source) => ({ type: "commentary", matchId, seq, text, source, createdAt: "" }),
      publish: (m) => published.push(m),
      log,
      now: () => now,
    });
    service.handle(ball({ seq: 1 }), score());
    await service.idle();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("paused for 30 s"));

    now = 29_000;
    service.handle(ball({ seq: 2 }), score());
    await service.idle();
    expect(write).toHaveBeenCalledTimes(1);

    now = 30_000;
    service.handle(ball({ seq: 3 }), score());
    await service.idle();
    expect(write).toHaveBeenCalledTimes(2);
    expect(published.map((m) => m.source)).toEqual(["template", "template", "ai"]);
  });
});

describe("isBigBall", () => {
  it("is true for wickets, boundaries and extras only", () => {
    const big = (partial: Partial<Ball>) => isBigBall(factsFor(ball(partial), score()));
    expect(big({ runs_bat: 4 })).toBe(true);
    expect(big({ runs_bat: 6 })).toBe(true);
    expect(big({ wicket_kind: "caught", wicket_player: "Arin Vale" })).toBe(true);
    expect(big({ extras_type: "wide", extras_runs: 1, is_legal: false })).toBe(true);
    expect(big({ runs_bat: 0 })).toBe(false);
    expect(big({ runs_bat: 3 })).toBe(false);
  });
});

describe("pauseAfter", () => {
  const err = (status: number, message = "", retryAfter?: string) =>
    Object.assign(new Error(message), { status, headers: new Headers(retryAfter ? { "retry-after": retryAfter } : {}) });

  it("uses the Retry-After header, then the retry time in the message, then a minute", () => {
    expect(pauseAfter(err(429, "retry in 58s", "12"))).toBe(12_000);
    expect(pauseAfter(err(429, "Please retry in 1.5s or upgrade"))).toBe(1500);
    expect(pauseAfter(err(429, "quota"))).toBe(60_000);
  });

  it("pauses briefly on 503 and not at all on other errors", () => {
    expect(pauseAfter(err(503))).toBe(10_000);
    expect(pauseAfter(err(500))).toBeNull();
    expect(pauseAfter(new Error("Request timed out"))).toBeNull();
  });
});
