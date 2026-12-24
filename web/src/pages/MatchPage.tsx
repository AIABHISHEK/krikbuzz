import { Link, useParams } from "react-router";
import type { ScorecardResponse } from "../api/types";
import { EmptyState, ErrorBanner, SkeletonRows } from "../components/Status";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useFetch } from "../hooks/useFetch";

/** Match screen. For now a snapshot of the score; the live scoreboard and feed replace it next. */
export function MatchPage() {
  const { id = "" } = useParams();
  const { data, error, loading, reload } = useFetch<ScorecardResponse>(
    `/api/matches/${encodeURIComponent(id)}/scorecard`,
  );
  useDocumentTitle(error?.status === 404 ? "Match not found" : (data?.match.title ?? "Match"));

  if (error?.status === 404) {
    return (
      <div className="page">
        <EmptyState title="Match not found" level={1}>
          This link doesn't match any game. <Link to="/">See all matches</Link>
        </EmptyState>
      </div>
    );
  }

  const current = data?.scorecard.innings.at(-1);
  return (
    <div className="page">
      {!data && <h1 className="kb-sr-only">Match</h1>}
      {error && <ErrorBanner message={error.message} onRetry={reload} />}
      {loading && !data && <SkeletonRows label="Loading match" />}
      {data && (
        <>
          <h1 className="page__title">{data.match.title}</h1>
          {current ? (
            <p>
              <span className="kb-heading">{current.battingTeam} </span>
              <span className="kb-num kb-heading">
                {current.runs}/{current.wickets}
              </span>
              <span className="kb-muted">
                {" "}
                after {current.overs} of {data.scorecard.oversPerInnings} overs
              </span>
            </p>
          ) : (
            <p className="kb-muted">The next game is about to start.</p>
          )}
          {data.scorecard.result && <p>{data.scorecard.result.summary}</p>}
        </>
      )}
    </div>
  );
}
