import type { Scorecard } from "@scoring";
import { useState } from "react";
import { Link, useParams } from "react-router";
import type { BallMessage } from "../api/types";
import { BallFeed } from "../components/match/BallFeed";
import { OverStrip } from "../components/match/OverStrip";
import { Scoreboard } from "../components/match/Scoreboard";
import { ScorecardTables } from "../components/match/ScorecardTables";
import { EmptyState, ErrorBanner, SkeletonRows } from "../components/Status";
import { Tabs } from "../components/Tabs";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { feedRows } from "../live/feed";
import { useLiveMatch } from "../live/useLiveMatch";

type TabId = "live" | "scorecard";
const TABS = [
  { id: "live", label: "Live" },
  { id: "scorecard", label: "Scorecard" },
] as const;

/**
 * What screen readers hear: one calm summary per over (and the result), never every
 * ball. The text only changes when an over ends, so the polite live region speaks then.
 */
function overSummary(balls: readonly BallMessage[], scorecard: Scorecard): string {
  if (scorecard.result) return scorecard.result.summary;
  const lastNote = feedRows(balls).findLast((row) => row.kind === "note");
  return lastNote?.kind === "note" ? lastNote.text : "";
}

export function MatchPage() {
  const { id = "" } = useParams();
  const live = useLiveMatch(id);
  const [tab, setTab] = useState<TabId>("live");
  useDocumentTitle(live.notFound ? "Match not found" : (live.match?.title ?? "Match"));

  if (live.notFound) {
    return (
      <div className="page">
        <EmptyState title="Match not found" level={1}>
          This link doesn't match any game. <Link to="/">See all matches</Link>
        </EmptyState>
      </div>
    );
  }

  const { match, gameNo, scorecard, balls } = live;
  const ready = !live.loading && match !== null && gameNo !== null && scorecard !== null;

  return (
    <div className="match">
      <h1 className="kb-sr-only">{match?.title ?? "Match"}</h1>
      {live.error && <ErrorBanner message={live.error.message} onRetry={live.reload} />}
      {!ready && !live.error && <SkeletonRows label="Loading match" rows={4} />}
      {ready && (
        <>
          <div className="kb-sticky">
            <Scoreboard match={match} gameNo={gameNo} scorecard={scorecard} />
            <OverStrip balls={balls} scorecard={scorecard} />
            <Tabs tabs={TABS} selected={tab} onSelect={setTab} label="Match sections" idPrefix="match" />
          </div>
          {live.connection === "reconnecting" && (
            <div className="kb-banner" role="status">
              <span>Reconnecting. You will get every ball you missed.</span>
            </div>
          )}
          <p className="kb-sr-only" aria-live="polite">
            {overSummary(balls, scorecard)}
          </p>
          <div
            role="tabpanel"
            id={`match-panel-${tab}`}
            aria-labelledby={`match-tab-${tab}`}
            tabIndex={0}
          >
            {tab === "live" ? <BallFeed balls={balls} /> : <ScorecardTables match={match} scorecard={scorecard} />}
          </div>
        </>
      )}
    </div>
  );
}
