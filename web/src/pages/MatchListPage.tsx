import { Link } from "react-router";
import type { Match, MatchStatus } from "../api/types";
import { EmptyState, ErrorBanner, SkeletonRows } from "../components/Status";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useEffect } from "react";
import { useFetch } from "../hooks/useFetch";
import { loadSavedMatchList, saveMatchList } from "../live/offline";

function StatusLabel({ status }: { status: MatchStatus }) {
  if (status === "live") {
    return (
      <span className="kb-live">
        <span className="kb-live__dot" aria-hidden="true" />
        Live
      </span>
    );
  }
  return <span>{status === "completed" ? "Result" : "Starting soon"}</span>;
}

export function MatchListPage() {
  useDocumentTitle("Matches");
  const fetched = useFetch<{ matches: Match[] }>("/api/matches");
  const { loading, reload } = fetched;
  useEffect(() => {
    if (fetched.data) saveMatchList(fetched.data.matches);
  }, [fetched.data]);
  // No network: the list saved last time, with a note instead of the error.
  const saved = fetched.error?.status === 0 && !fetched.data ? loadSavedMatchList() : null;
  const data = fetched.data ?? saved;
  const error = saved ? null : fetched.error;

  return (
    <div className="page">
      <h1 className="page__title">Matches</h1>
      {error && <ErrorBanner message={error.message} onRetry={reload} />}
      {saved && (
        <div className="kb-banner" role="status">
          <span>You're offline. This list was saved earlier and may be out of date.</span>
          <button className="kb-button kb-button--quiet" type="button" onClick={reload}>
            Retry
          </button>
        </div>
      )}
      {loading && !data && <SkeletonRows label="Loading matches" />}
      {data && data.matches.length === 0 && (
        <EmptyState title="No matches right now">Check back soon for the next one.</EmptyState>
      )}
      {data && data.matches.length > 0 && (
        <ul className="match-list">
          {data.matches.map((match) => (
            <li key={match.id}>
              <Link className="match-row" to={`/match/${encodeURIComponent(match.id)}`}>
                <span className="match-row__title">{match.title}</span>
                <span className="match-row__meta">
                  <StatusLabel status={match.status} />
                  <span>{match.oversPerInnings} overs a side</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
