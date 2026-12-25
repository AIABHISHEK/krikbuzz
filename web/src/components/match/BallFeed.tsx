import type { BallMessage } from "../../api/types";
import { chipKind, chipLabel, chipName, outcomeText, overBall } from "../../live/describe";
import { feedRows } from "../../live/feed";

interface BallFeedProps {
  balls: readonly BallMessage[];
  /** Commentary line by seq; a ball without one shows just its outcome. */
  commentary?: ReadonlyMap<number, string>;
}

/** Every delivery of the game, newest first (design system: BallFeed). */
export function BallFeed({ balls, commentary }: BallFeedProps) {
  if (balls.length === 0) {
    return (
      <div className="kb-empty">
        <h2 className="kb-heading">No balls yet</h2>
        <p className="kb-empty__text">The first ball of this game is about to be bowled.</p>
      </div>
    );
  }
  const rows = feedRows(balls).reverse();
  return (
    <ol className="kb-feed" aria-label="Ball by ball">
      {rows.map((row) =>
        row.kind === "note" ? (
          <li key={row.key} className="kb-feed__divider">
            {row.text}
          </li>
        ) : (
          <li key={row.ball.seq} className={row.ball.wicket_kind ? "kb-feed__item kb-feed__item--wicket" : "kb-feed__item"}>
            <span className="kb-feed__over">{overBall(row.ball)}</span>
            <span className={`kb-ball kb-ball--${chipKind(row.ball)}`} aria-label={chipName(row.ball)}>
              {chipLabel(row.ball)}
            </span>
            <div>
              <p className="kb-feed__line">
                <strong>
                  {row.ball.bowler} to {row.ball.batter}
                </strong>
                ,{" "}
                {row.ball.wicket_kind ? (
                  <span className="kb-feed__out">{outcomeText(row.ball)}</span>
                ) : (
                  outcomeText(row.ball)
                )}
              </p>
              {commentary?.has(row.ball.seq) && <p className="kb-feed__comment">{commentary.get(row.ball.seq)}</p>}
            </div>
          </li>
        ),
      )}
    </ol>
  );
}
