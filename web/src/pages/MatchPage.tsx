import type { Scorecard } from "@scoring";
import { useState } from "react";
import { Link, useParams } from "react-router";
import type { BallMessage } from "../api/types";
import { useAuth } from "../auth/context";
import { AskPanel } from "../components/match/AskPanel";
import { BallFeed } from "../components/match/BallFeed";
import { ChatPanel } from "../components/match/ChatPanel";
import { Leaderboard } from "../components/match/Leaderboard";
import { OverStrip } from "../components/match/OverStrip";
import { PredictCard } from "../components/match/PredictCard";
import { WicketAlerts } from "../components/match/WicketAlerts";
import { useWicketAlerts } from "../live/useWicketAlerts";
import { Scoreboard } from "../components/match/Scoreboard";
import { ScorecardTables } from "../components/match/ScorecardTables";
import { EmptyState, ErrorBanner, SkeletonRows } from "../components/Status";
import { Tabs } from "../components/Tabs";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useMediaQuery, WIDE_SCREEN } from "../hooks/useMediaQuery";
import { feedRows } from "../live/feed";
import { offlineLine } from "../live/offline";
import { clockTime } from "../live/simulator";
import { useAsk } from "../live/useAsk";
import { useChat } from "../live/useChat";
import { useCommentary } from "../live/useCommentary";
import { useLeaderboard } from "../live/useLeaderboard";
import { useLiveMatch } from "../live/useLiveMatch";
import { useSummaries, type Summaries } from "../live/useSummaries";
import { usePredictions } from "../live/usePredictions";

type MainTab = "live" | "scorecard";
type SideTab = "leaderboard" | "chat" | "ask";
type TabId = MainTab | SideTab;
const MAIN_TABS = [
  { id: "live", label: "Live" },
  { id: "scorecard", label: "Scorecard" },
] as const;
const SIDE_TABS = [
  { id: "chat", label: "Chat" },
  { id: "ask", label: "Ask" },
  { id: "leaderboard", label: "Leaderboard" },
] as const;
// Phones: one row of five tabs.
const PHONE_TABS = [MAIN_TABS[0], MAIN_TABS[1], SIDE_TABS[2], SIDE_TABS[0], SIDE_TABS[1]] as const;
const isMainTab = (id: TabId): id is MainTab => id === "live" || id === "scorecard";

/** Changes whenever an over (or an innings) ends: the moment the leaderboard changes. */
function finishedOversKey(scorecard: Scorecard | null): string {
  if (!scorecard) return "";
  return scorecard.innings.map((i) => `${Math.floor(i.legalBalls / 6)}${i.complete ? "c" : ""}`).join("|");
}

/**
 * What screen readers hear: one calm summary per over (and the result), never every
 * ball. The text only changes when an over ends, so the polite live region speaks then.
 */
function overSummary(balls: readonly BallMessage[], scorecard: Scorecard, summaries: Summaries): string {
  // An innings summary is read once, until the next innings' first ball.
  const latest = summaries.get(2) ?? summaries.get(1);
  if (latest && latest.innings === balls.at(-1)?.innings) return `${latest.summary} ${latest.highlights.join(" ")}`;
  if (scorecard.result) return scorecard.result.summary;
  const lastNote = feedRows(balls).findLast((row) => row.kind === "note");
  return lastNote?.kind === "note" ? lastNote.text : "";
}

export function MatchPage() {
  const { id = "" } = useParams();
  // From 1024px the screen has two columns, each with its own tabs (design system:
  // main for the feed and scorecard, a side column for predict, chat, ask and the
  // leaderboard). Both choices are kept, so resizing never loses a fan's place.
  const wide = useMediaQuery(WIDE_SCREEN);
  const [mainTab, setMainTab] = useState<MainTab>("live");
  const [sideTab, setSideTab] = useState<SideTab>("chat");
  const [phoneColumn, setPhoneColumn] = useState<"main" | "side">("main");
  const phoneTab: TabId = phoneColumn === "main" ? mainTab : sideTab;
  const selectMainTab = (next: MainTab) => {
    setMainTab(next);
    setPhoneColumn("main");
  };
  const selectSideTab = (next: SideTab) => {
    setSideTab(next);
    setPhoneColumn("side");
  };
  const selectPhoneTab = (next: TabId) => (isMainTab(next) ? selectMainTab(next) : selectSideTab(next));
  const showing = (t: TabId) => (wide ? t === mainTab || t === sideTab : t === phoneTab);
  const chat = useChat(id, showing("chat"));
  // Kept while switching tabs, so answers are still there when the fan comes back.
  const ask = useAsk(id);
  // Chat and commentary ride the same socket; after a drop they reload what was missed
  // (balls catch up by seq on their own). The callbacks run after render, once
  // `commentary` below exists.
  const live = useLiveMatch(id, {
    onChat: chat.receive,
    onCommentary: (line) => commentary.receive(line),
    onSummary: (summary) => summaries.receive(summary),
    onReconnected: () => {
      void chat.catchUp();
      commentary.catchUp();
      summaries.catchUp();
    },
  });
  const commentary = useCommentary(id, live.gameNo);
  const summaries = useSummaries(id, live.gameNo);
  const { state: auth } = useAuth();
  const signedIn = auth.status === "signedIn";
  const predictions = usePredictions(id, live.gameNo, signedIn);
  const alerts = useWicketAlerts(id, signedIn);
  const board = useLeaderboard(id, live.gameNo, {
    active: showing("leaderboard"),
    // Also changes when the fan signs in or out, so the "You" row updates.
    overKey: `${finishedOversKey(live.scorecard)}:${signedIn}`,
  });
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
  const userId = auth.status === "signedIn" ? auth.user.id : null;

  function panel(t: TabId, contained: boolean) {
    if (!ready) return null;
    switch (t) {
      case "live":
        return (
          <>
            {!wide && <PredictCard gameNo={gameNo} balls={balls} scorecard={scorecard} signedIn={signedIn} predictions={predictions} />}
            {!wide && <WicketAlerts alerts={alerts} signedIn={signedIn} />}
            <BallFeed balls={balls} commentary={commentary.lines} summaries={summaries.summaries} />
          </>
        );
      case "scorecard":
        return <ScorecardTables match={match} scorecard={scorecard} summaries={summaries.summaries} />;
      case "leaderboard":
        return (
          <>
            {board.error && <ErrorBanner message={board.error.message} onRetry={board.reload} />}
            {board.loading && <SkeletonRows label="Loading leaderboard" rows={4} />}
            {board.data && <Leaderboard data={board.data} />}
          </>
        );
      case "ask":
        return <AskPanel ask={ask} />;
      case "chat":
        return <ChatPanel chat={chat} userId={userId} contained={contained} />;
    }
  }
  const tabPanel = (t: TabId, contained = false) => (
    <div role="tabpanel" id={`match-panel-${t}`} aria-labelledby={`match-tab-${t}`} tabIndex={0} className="match__panel">
      {panel(t, contained)}
    </div>
  );

  return (
    <div className={wide ? "match match--wide" : "match"}>
      <h1 className="kb-sr-only">{match?.title ?? "Match"}</h1>
      {live.error && <ErrorBanner message={live.error.message} onRetry={live.reload} />}
      {!ready && !live.error && <SkeletonRows label="Loading match" rows={4} />}
      {ready && (
        <div className="match__columns">
          <div className="match__main">
            <div className="kb-sticky">
              <Scoreboard match={match} gameNo={gameNo} scorecard={scorecard} saved={live.offline !== null} />
              <OverStrip balls={balls} scorecard={scorecard} />
              {wide ? (
                <Tabs tabs={MAIN_TABS} selected={mainTab} onSelect={selectMainTab} label="Match sections" idPrefix="match" />
              ) : (
                <Tabs tabs={PHONE_TABS} selected={phoneTab} onSelect={selectPhoneTab} label="Match sections" idPrefix="match" />
              )}
            </div>
            {live.pause && live.connection !== "reconnecting" && (
              <div className="kb-banner" role="status">
                <span>
                  Paused by the match admin.
                  {live.pause.resumesAt && ` Play resumes by ${clockTime(live.pause.resumesAt)}.`}
                </span>
              </div>
            )}
            {live.offline && (
              <div className="kb-banner" role="status">
                <span>{offlineLine(scorecard)}</span>
              </div>
            )}
            {live.connection === "reconnecting" && !live.offline && (
              <div className="kb-banner" role="status">
                <span>Reconnecting. You will get every ball you missed.</span>
              </div>
            )}
            <p className="kb-sr-only" aria-live="polite">
              {overSummary(balls, scorecard, summaries.summaries)}
            </p>
            {tabPanel(wide ? mainTab : phoneTab)}
          </div>
          {wide && (
            <aside className="match__side" aria-label="Predict and fans">
              <PredictCard gameNo={gameNo} balls={balls} scorecard={scorecard} signedIn={signedIn} predictions={predictions} />
              <WicketAlerts alerts={alerts} signedIn={signedIn} />
              <Tabs tabs={SIDE_TABS} selected={sideTab} onSelect={selectSideTab} label="Fan sections" idPrefix="match" />
              {tabPanel(sideTab, true)}
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
