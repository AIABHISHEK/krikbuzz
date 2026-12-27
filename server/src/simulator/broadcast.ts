import { toBallMessage, type BallRow } from "../balls/repo.js";
import type { ScoreAfter } from "../commentary/facts.js";
import type { CommentaryService } from "../commentary/service.js";
import type { BallBus } from "../realtime/bus.js";

/**
 * Sends each committed ball to the hub, then starts its commentary. The ball goes out
 * first and never waits: commentary follows when ready, on its own message.
 */
export function broadcastBalls(
  simulator: { on(event: "ball", listener: (row: BallRow, score: ScoreAfter) => void): unknown },
  {
    bus,
    commentary,
    alerts,
  }: {
    bus: BallBus;
    commentary: Pick<CommentaryService, "handle">;
    /** Wicket alerts, sent after the ball (none when push is off). */
    alerts?: { handle(row: BallRow, score: ScoreAfter): void };
  },
): void {
  simulator.on("ball", (row, score) => {
    bus.publish(toBallMessage(row));
    commentary.handle(row, score);
    alerts?.handle(row, score);
  });
}
