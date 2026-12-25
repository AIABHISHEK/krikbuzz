import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import type { BallRow } from "../../src/balls/repo.js";
import type { ScoreAfter } from "../../src/commentary/facts.js";
import type { CommentaryMessage } from "../../src/commentary/repo.js";
import { CommentaryService } from "../../src/commentary/service.js";
import { InMemoryBallBus } from "../../src/realtime/bus.js";
import { broadcastBalls } from "../../src/simulator/broadcast.js";
import type { SimulatorEvents } from "../../src/simulator/simulator.js";

const row: BallRow = {
  match_id: "m1", game_no: 1, seq: 1, innings: 1, over_no: 0, ball_in_over: 0, batting_team: "Coastal Cyclones",
  batter: "Arin Vale", non_striker: "Kabir Stone", bowler: "Kiran Holt", runs_bat: 4, extras_type: null,
  extras_runs: 0, is_legal: true, wicket_kind: null, wicket_player: null, created_at: new Date(0),
};
const score: ScoreAfter = { runs: 4, wickets: 0, legalBalls: 1, target: null, oversPerInnings: 5 };

describe("broadcastBalls", () => {
  it("sends the ball before its commentary, while the AI is still writing", async () => {
    const simulator = new EventEmitter<SimulatorEvents>();
    const bus = new InMemoryBallBus();
    const order: string[] = [];
    bus.subscribe("m1", (ball) => order.push(`ball ${ball.seq}`));

    let finish: (line: string) => void = () => {};
    const commentary = new CommentaryService({
      writer: { write: () => new Promise<string>((resolve) => (finish = resolve)) },
      roster: ["Arin Vale", "Kabir Stone", "Kiran Holt"],
      store: async (matchId, seq, text, source) => ({ type: "commentary", matchId, seq, text, source, createdAt: "" }),
      publish: (m: CommentaryMessage) => order.push(`commentary ${m.seq} ${m.source}`),
    });
    broadcastBalls(simulator, { bus, commentary });

    simulator.emit("ball", row, score);
    expect(order).toEqual(["ball 1"]);

    finish("FOUR! Arin Vale off Kiran Holt.");
    await commentary.idle();
    expect(order).toEqual(["ball 1", "commentary 1 ai"]);
  });
});
