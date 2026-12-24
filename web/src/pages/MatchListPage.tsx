import { Link } from "react-router";
import type { Match, MatchStatus } from "../api/types";
import { EmptyState, ErrorBanner, SkeletonRows } from "../components/Status";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useFetch } from "../hooks/useFetch";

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
  const { data, error, loading, reload } = useFetch<{ matches: Match[] }>("/api/matches");

  return (
    <div className="page">
      <h1 className="page__title">Matches</h1>
      {error && <ErrorBanner message={error.message} onRetry={reload} />}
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
