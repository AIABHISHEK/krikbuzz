import { afterAll, describe, expect, it } from "vitest";
import type { BallRow } from "../src/balls/repo.js";
import { closeDb, pool } from "../src/db.js";
import { ensureMatch, findMatch } from "../src/matches/repo.js";
import { createPrediction } from "../src/predictions/repo.js";
import { buildScorecard, BUCKETS, pointsFor, totalRuns } from "../src/scoring/index.js";
import type { ScoreAfter } from "../src/commentary/facts.js";
import { insertUser } from "../src/users/repo.js";
import { seededRng } from "../src/simulator/rng.js";
import { MatchSimulator } from "../src/simulator/simulator.js";
import { DEMO_TEAMS } from "../src/simulator/teams.js";

afterAll(() => closeDb());

function makeSim(matchId: string, seed = 1) {
  return new MatchSimulator({
    matchId,
    title: "Test match",
    teams: DEMO_TEAMS,
    oversPerInnings: 1, // about 13 balls per game, so a few games pass quickly
    intervalMs: 2,
    gapBetweenGamesMs: 2,
    rng: seededRng(seed),
  });
}

function collect(sim: MatchSimulator, count: number): Promise<BallRow[]> {
  const got: BallRow[] = [];
  return new Promise((resolve) => {
    const onBall = (ball: BallRow) => {
      got.push(ball);
      if (got.length === count) {
        sim.off("ball", onBall);
        resolve(got);
      }
    };
    sim.on("ball", onBall);
  });
}

async function storedSeqs(matchId: string): Promise<number[]> {
  const { rows } = await pool.query<{ seq: number }>("SELECT seq FROM balls WHERE match_id = $1 ORDER BY seq", [
    matchId,
  ]);
  return rows.map((r) => r.seq);
}

describe("MatchSimulator (database)", () => {
  it("stores every ball with a gap-free increasing seq across games", async () => {
    const matchId = `sim-${crypto.randomUUID()}`;
    const sim = makeSim(matchId);
    expect(await sim.start()).toBe(true);
    const emitted = await collect(sim, 40);
    await sim.stop();

    const seqs = await storedSeqs(matchId);
    expect(seqs).toEqual(Array.from({ length: seqs.length }, (_, i) => i + 1));
    expect(emitted.map((b) => b.seq)).toEqual(seqs.slice(0, 40));

    // 40 balls of 1-over games spans more than one game; seq never restarts.
    const games = new Set(emitted.map((b) => b.game_no));
    expect(games.size).toBeGreaterThan(1);
    const match = await findMatch(matchId);
    expect(match!.current_game).toBe(Math.max(...games));
  });

  it("sends with each ball the score right after it, matching the scorecard", async () => {
    const matchId = `sim-${crypto.randomUUID()}`;
    const sim = makeSim(matchId, 5);
    const got: [BallRow, ScoreAfter][] = [];
    const gameOver = new Promise<void>((resolve) => sim.once("gameEnd", () => resolve()));
    sim.on("ball", (row, score) => got.push([row, score]));
    await sim.start();
    await gameOver;
    await sim.stop();

    const game1 = got.filter(([row]) => row.game_no === 1);
    expect(game1.some(([row]) => row.innings === 2)).toBe(true);
    for (const [i, [row, score]] of game1.entries()) {
      const card = buildScorecard(
        game1.slice(0, i + 1).map(([b]) => b),
        { oversPerInnings: 1 },
      );
      const inn = card.innings[row.innings - 1]!;
      expect(score).toEqual({
        runs: inn.runs,
        wickets: inn.wickets,
        legalBalls: inn.legalBalls,
        target: row.innings === 2 ? card.innings[0]!.runs + 1 : null,
        oversPerInnings: 1,
      });
    }
  });

  it("resumes the same game with the next seq after a restart", async () => {
    const matchId = `sim-${crypto.randomUUID()}`;
    const first = makeSim(matchId, 3);
    await first.start();
    const before = await collect(first, 5);
    await first.stop();
    const last = (await storedSeqs(matchId)).at(-1)!;

    const second = makeSim(matchId, 4);
    await second.start();
    const [next] = await collect(second, 1);
    await second.stop();

    expect(next!.seq).toBe(last + 1);
    expect(next!.game_no).toBe(before.at(-1)!.game_no);
    // The innings carries on: no new game started just because the process restarted.
    expect(next!.innings).toBe(before.at(-1)!.innings);
  });

  it("scores predictions for every over it bowls, in both innings", async () => {
    const matchId = `sim-${crypto.randomUUID()}`;
    await ensureMatch({ id: matchId, title: "Test match", teamA: "A", teamB: "B", oversPerInnings: 1 });
    const users = await Promise.all(
      BUCKETS.map((_, i) =>
        insertUser({ email: `${crypto.randomUUID()}@example.com`, name: `Fan ${i}`, passwordHash: "x", role: "fan" }),
      ),
    );
    for (const [i, user] of users.entries()) {
      for (const inningsNo of [1, 2] as const) {
        const r = await createPrediction({ userId: user.id, matchId, innings: inningsNo, over: 0, bucket: BUCKETS[i]! });
        expect(r.kind).toBe("created");
      }
    }

    const sim = makeSim(matchId, 9);
    const gameOver = new Promise<void>((resolve) => sim.once("gameEnd", () => resolve()));
    await sim.start();
    await gameOver;
    await sim.stop();

    const { rows: balls } = await pool.query<BallRow>("SELECT * FROM balls WHERE match_id = $1 AND game_no = 1", [matchId]);
    const { rows: predictions } = await pool.query<{ innings: 1 | 2; bucket: (typeof BUCKETS)[number]; points: number | null }>(
      "SELECT innings, bucket, points FROM predictions WHERE match_id = $1",
      [matchId],
    );
    expect(predictions).toHaveLength(6);
    for (const p of predictions) {
      const runs = balls.filter((b) => b.innings === p.innings && b.over_no === 0).reduce((s, b) => s + totalRuns(b), 0);
      expect(p.points, `innings ${p.innings} ${p.bucket}`).toBe(pointsFor(p.bucket, runs));
    }
  });

  it("lets only one simulator lead a match", async () => {
    const matchId = `sim-${crypto.randomUUID()}`;
    const leader = makeSim(matchId);
    const follower = makeSim(matchId);
    expect(await leader.start()).toBe(true);
    expect(await follower.start()).toBe(false);
    expect(follower.status.leader).toBe(false);

    await leader.stop();
    expect(await follower.start()).toBe(true);
    await follower.stop();
  });

  it("a leader whose lock connection dies writes nothing more; the follower takes over cleanly", async () => {
    const matchId = `sim-${crypto.randomUUID()}`;
    const leader = makeSim(matchId, 5);
    const follower = new MatchSimulator({
      matchId,
      title: "Test match",
      teams: DEMO_TEAMS,
      oversPerInnings: 1,
      intervalMs: 2,
      gapBetweenGamesMs: 2,
      lockRetryMs: 20,
      rng: seededRng(6),
    });
    const fromLeader: number[] = [];
    const fromFollower: number[] = [];
    leader.on("ball", (b) => fromLeader.push(b.seq));
    follower.on("ball", (b) => fromFollower.push(b.seq));

    await leader.start();
    await collect(leader, 3);
    follower.run(); // keeps retrying for the lock

    // Kill the leader's lock session from outside, as a dropped connection would.
    // Only this match's lock: other test files run simulators at the same time.
    // A one-key advisory lock stores the key's low 32 bits in objid.
    const { rows } = await pool.query<{ pid: number }>(
      `SELECT l.pid FROM pg_locks l JOIN pg_database d ON d.oid = l.database
       WHERE l.locktype = 'advisory' AND l.granted AND d.datname = current_database()
         AND l.objid = (hashtext($1)::bigint & 4294967295)::oid`,
      [`krikbuzz:simulator:${matchId}`],
    );
    expect(rows).toHaveLength(1);
    await pool.query("SELECT pg_terminate_backend($1)", [rows[0]!.pid]);

    await collect(follower, 10);
    await follower.stop();
    await leader.stop();

    // Every stored ball came from exactly one simulator, and the leader's balls all precede the follower's.
    const seqs = await storedSeqs(matchId);
    expect([...fromLeader, ...fromFollower].sort((a, b) => a - b)).toEqual(seqs);
    expect(Math.max(...fromLeader)).toBeLessThan(Math.min(...fromFollower));

    // One consistent game state: overs and balls follow the legal-ball count with no repeats.
    const { rows: balls } = await pool.query<{ game_no: number; innings: number; over_no: number; ball_in_over: number; is_legal: boolean }>(
      "SELECT game_no, innings, over_no, ball_in_over, is_legal FROM balls WHERE match_id = $1 ORDER BY seq",
      [matchId],
    );
    const legal = new Map<string, number>();
    for (const b of balls) {
      const key = `${b.game_no}:${b.innings}`;
      const n = legal.get(key) ?? 0;
      expect([b.over_no, b.ball_in_over]).toEqual([Math.floor(n / 6), n % 6]);
      legal.set(key, n + (b.is_legal ? 1 : 0));
    }
  });

  it("marks the match live and creates it once", async () => {
    const matchId = `sim-${crypto.randomUUID()}`;
    const sim = makeSim(matchId);
    await sim.start();
    await collect(sim, 1);
    await sim.stop();
    const match = await findMatch(matchId);
    expect(match).toMatchObject({ id: matchId, overs_per_innings: 1, team_a: DEMO_TEAMS[0].name });
  });
});
