import type { InningsScore, Scorecard } from "@scoring";
import type { Match } from "../../api/types";
import { runs } from "../../live/describe";

const ordinal = (n: 1 | 2) => (n === 1 ? "1st" : "2nd");
const balls = (n: number) => `${n} ${n === 1 ? "ball" : "balls"}`;

function otherTeam(match: Match, team: string) {
  return match.teamA === team ? match.teamB : match.teamA;
}

/** The match at a glance (design system: Scoreboard). */
export function Scoreboard({
  match,
  gameNo,
  scorecard,
  saved = false,
}: {
  match: Match;
  gameNo: number;
  scorecard: Scorecard;
  /** Showing the game saved for offline use: not live. */
  saved?: boolean;
}) {
  const current: InningsScore | undefined = scorecard.innings.at(-1);
  const first = scorecard.innings[0];
  const { result } = scorecard;

  if (!current) {
    return (
      <section className="kb-scoreboard" aria-label="Score">
        <div className="kb-scoreboard__status">
          <span>Game {gameNo}</span>
        </div>
        <p className="kb-scoreboard__team">
          {match.teamA} vs {match.teamB}
        </p>
        <p className="kb-scoreboard__meta">The first ball is about to be bowled.</p>
      </section>
    );
  }

  const chasing = current.chase && !current.complete ? current.chase : null;
  const otherScore = current.innings === 2 && first ? `${first.runs}/${first.wickets}` : null;

  return (
    <section className="kb-scoreboard" aria-label="Score">
      <div className="kb-scoreboard__status">
        {result ? (
          <span>Result</span>
        ) : saved ? (
          <span>Saved</span>
        ) : (
          <span className="kb-live">
            <span className="kb-live__dot" aria-hidden="true" />
            Live
          </span>
        )}
        <span>
          Game {gameNo}, {ordinal(current.innings)} innings
        </span>
      </div>
      <div className="kb-scoreboard__row">
        <span className="kb-scoreboard__team">{current.battingTeam}</span>
        <span className="kb-scoreboard__score">
          {current.runs}/{current.wickets}
        </span>
      </div>
      <div className="kb-scoreboard__meta">
        <span>
          {current.overs} of {scorecard.oversPerInnings} overs
        </span>
        <span>Run rate {current.runRate.toFixed(2)}</span>
        {chasing?.requiredRunRate != null && <span>Needs {chasing.requiredRunRate.toFixed(2)}</span>}
        {/* Shown only in the compact board on short screens, where the other team's row is hidden. */}
        {otherScore && first && (
          <span className="kb-scoreboard__compact-only">
            {first.battingTeam} {otherScore}
          </span>
        )}
      </div>
      {result ? (
        <p className="kb-scoreboard__chase">
          {result.summary}. Next game starts in a moment.
        </p>
      ) : chasing ? (
        <p className="kb-scoreboard__chase">
          Need {runs(chasing.runsNeeded)} from {balls(chasing.ballsLeft)}
        </p>
      ) : null}
      <div className="kb-scoreboard__divider kb-scoreboard__full-only" />
      <div className="kb-scoreboard__row kb-scoreboard__full-only">
        <span className="kb-scoreboard__team kb-scoreboard__team--other">{otherTeam(match, current.battingTeam)}</span>
        <span className={otherScore ? "kb-scoreboard__score-small" : "kb-scoreboard__meta"}>
          {otherScore ?? "Yet to bat"}
        </span>
      </div>
    </section>
  );
}
