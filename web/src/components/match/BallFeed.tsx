import type { BallMessage } from "../../api/types";
import { chipKind, chipLabel, chipName, outcomeText, overBall } from "../../live/describe";
import { feedRows } from "../../live/feed";
import { summaryTitle, type Summaries } from "../../live/useSummaries";
import { InningsSummary } from "./InningsSummary";

interface BallFeedProps {
  balls: readonly BallMessage[];
  /** Commentary line by seq; a ball without one shows just its outcome. */
  commentary?: ReadonlyMap<number, string>;
  /** Innings summaries of this game; each shows where its innings ended. */
  summaries?: Summaries;
}

/** Every delivery of the game, newest first (design system: BallFeed). */
function SummaryRow({ summary }: { summary: Parameters<typeof InningsSummary>[0]["summary"] }) {
  return (
    <li className="kb-feed__summary">
      <InningsSummary summary={summary} title={summaryTitle(summary.innings)} />
    </li>
  );
}

export function BallFeed({ balls, commentary, summaries }: BallFeedProps) {
  if (balls.length === 0) {
    return (
      <div className="kb-empty">
        <h2 className="kb-heading">No balls yet</h2>
        <p className="kb-empty__text">The first ball of this game is about to be bowled.</p>
      </div>
    );
  }
  const rows = feedRows(balls).reverse();
  // Newest first: a summary sits right above the next innings' first ball (under the
  // innings-break note), or at the top while nothing has been bowled after it.
  const latestInnings = balls.at(-1)!.innings;
  const first = summaries?.get(1);
  const second = summaries?.get(2);
  const onTop = second ?? (first && latestInnings === 1 ? first : undefined);
  return (
    <ol className="kb-feed" aria-label="Ball by ball">
      {onTop && <SummaryRow key={`summary-${onTop.innings}`} summary={onTop} />}
      {rows.map((row) =>
        row.kind === "note" ? (
          [
            <li key={row.key} className="kb-feed__divider">
              {row.text}
            </li>,
            row.key.startsWith("break-") && first && first !== onTop ? <SummaryRow key="summary-1" summary={first} /> : null,
          ]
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
