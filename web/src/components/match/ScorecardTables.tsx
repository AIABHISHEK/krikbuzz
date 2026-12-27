import type { Extras, InningsScore, Scorecard } from "@scoring";
import type { Match } from "../../api/types";
import { dismissalText } from "../../live/describe";
import type { Summaries } from "../../live/useSummaries";
import { InningsSummary } from "./InningsSummary";

function extrasText(extras: Extras): string {
  const parts: string[] = [];
  const add = (n: number, one: string, many: string) => n > 0 && parts.push(`${n} ${n === 1 ? one : many}`);
  add(extras.wide, "wide", "wides");
  add(extras.noball, "no-ball", "no-balls");
  add(extras.bye, "bye", "byes");
  add(extras.legbye, "leg bye", "leg byes");
  return parts.join(", ");
}

function Innings({ innings, bowlingTeam }: { innings: InningsScore; bowlingTeam: string }) {
  return (
    <>
      <div className="table-scroll">
        <table className="kb-table">
          <caption>{innings.battingTeam} batting</caption>
          <thead>
            <tr>
              <th scope="col">Batter</th>
              <th scope="col"><abbr title="Runs">R</abbr></th>
              <th scope="col"><abbr title="Balls">B</abbr></th>
              <th scope="col">4s</th>
              <th scope="col">6s</th>
              <th scope="col"><abbr title="Strike rate">SR</abbr></th>
            </tr>
          </thead>
          <tbody>
            {innings.batters.map((b) => (
              <tr key={b.name}>
                <td>
                  <span className="kb-table__name">{b.name}</span>
                  <span className="kb-table__how">{b.dismissal ? dismissalText(b.dismissal.kind, b.dismissal.bowler) : "Not out"}</span>
                </td>
                <td>{b.runs}</td>
                <td>{b.balls}</td>
                <td>{b.fours}</td>
                <td>{b.sixes}</td>
                <td>{b.strikeRate.toFixed(2)}</td>
              </tr>
            ))}
            <tr>
              <td>
                Extras <span className="kb-table__how kb-table__how--inline">{extrasText(innings.extras)}</span>
              </td>
              <td>{innings.extras.total}</td>
              <td colSpan={4} />
            </tr>
            <tr className="kb-table__total">
              <td>
                Total <span className="kb-table__how kb-table__how--inline">{innings.overs} overs</span>
              </td>
              <td>
                {innings.runs}/{innings.wickets}
              </td>
              <td colSpan={4} />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="table-scroll">
        <table className="kb-table">
          <caption>{bowlingTeam} bowling</caption>
          <thead>
            <tr>
              <th scope="col">Bowler</th>
              <th scope="col"><abbr title="Overs">O</abbr></th>
              <th scope="col"><abbr title="Maidens">M</abbr></th>
              <th scope="col"><abbr title="Runs">R</abbr></th>
              <th scope="col"><abbr title="Wickets">W</abbr></th>
              <th scope="col"><abbr title="Economy">Econ</abbr></th>
            </tr>
          </thead>
          <tbody>
            {innings.bowlers.map((b) => (
              <tr key={b.name}>
                <td>
                  <span className="kb-table__name">{b.name}</span>
                </td>
                <td>{b.overs}</td>
                <td>{b.maidens}</td>
                <td>{b.runs}</td>
                <td>{b.wickets}</td>
                <td>{b.economy === null ? "–" : b.economy.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Batting and bowling for each innings of the current game (design system: Scorecard). */
export function ScorecardTables({
  match,
  scorecard,
  summaries,
}: {
  match: Match;
  scorecard: Scorecard;
  /** Shown under each finished innings. */
  summaries?: Summaries;
}) {
  if (scorecard.innings.length === 0) {
    return (
      <div className="kb-empty">
        <h2 className="kb-heading">No scorecard yet</h2>
        <p className="kb-empty__text">It fills in from the first ball of this game.</p>
      </div>
    );
  }
  return (
    <div>
      {scorecard.innings.map((innings) => {
        const summary = summaries?.get(innings.innings);
        return (
          <div key={innings.innings}>
            <Innings innings={innings} bowlingTeam={match.teamA === innings.battingTeam ? match.teamB : match.teamA} />
            {summary && <InningsSummary summary={summary} title={`${innings.battingTeam} innings summary`} />}
          </div>
        );
      })}
    </div>
  );
}
