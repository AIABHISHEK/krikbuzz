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
  { bus, commentary }: { bus: BallBus; commentary: Pick<CommentaryService, "handle"> },
): void {
  simulator.on("ball", (row, score) => {
    bus.publish(toBallMessage(row));
    commentary.handle(row, score);
  });
}
