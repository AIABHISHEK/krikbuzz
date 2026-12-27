import { buildScorecard, type Scorecard } from "@scoring";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ApiError, apiFetch, NETWORK_ERROR_MESSAGE } from "../api/client";
import type {
  BallMessage,
  BallsResponse,
  ChatMessage,
  CommentaryMessage,
  ScorecardResponse,
  SimulatorNotice,
  SummaryMessage,
} from "../api/types";
import { loadSavedMatch, saveMatch } from "./offline";
import { initialLiveState, liveReducer } from "./state";

export interface LiveOptions {
  /** Waits between reconnect attempts; the last one repeats. Each wait is jittered to 50–100%. */
  backoffMs?: readonly number[];
  /** Reconnect after this long without a message while a game is in progress. */
  staleMs?: number;
  random?: () => number;
  /** Chat messages from the same socket. */
  onChat?: (message: ChatMessage) => void;
  /** Commentary lines from the same socket. */
  onCommentary?: (message: CommentaryMessage) => void;
  /** Innings summaries from the same socket. */
  onSummary?: (message: SummaryMessage) => void;
  /** Called when the socket opens again after a drop, to catch up on what is not replayed by seq (chat, commentary, summaries). */
  onReconnected?: () => void;
}

const DEFAULT_BACKOFF_MS = [1000, 2000, 4000, 8000, 10000];
const DEFAULT_STALE_MS = 15000;

function wsUrl(matchId: string, since: number | null): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const query = new URLSearchParams({ matchId });
  if (since !== null) query.set("since", String(since));
  // One socket for balls, chat, commentary, simulator notices and summaries; without these the server sends balls only.
  query.set("chat", "1");
  query.set("commentary", "1");
  query.set("simulator", "1");
  query.set("summary", "1");
  return `${protocol}//${window.location.host}/ws?${query}`;
}

/**
 * Live data for one match: the current game's balls from REST, then every new ball
 * from the WebSocket, with the score rebuilt in the browser by the shared engine.
 * Reconnects with `since=<last seq>` so no ball is missed.
 */
export function useLiveMatch(matchId: string, options: LiveOptions = {}) {
  // Read through a ref: callers may pass a new options object each render,
  // and that must not reopen the socket.
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  const [state, dispatch] = useReducer(liveReducer, initialLiveState);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadError, setLoadError] = useState<{ attempt: number; error: ApiError } | null>(null);
  // Paused by an admin, from the server's simulator notices.
  const [simulator, setSimulator] = useState<SimulatorNotice | null>(null);

  const scorecard: Scorecard | null = useMemo(
    () => (state.match ? buildScorecard(state.balls, { oversPerInnings: state.match.oversPerInnings }) : null),
    [state.match, state.balls],
  );
  const gameInProgress = state.match !== null && state.match.status !== "scheduled" && !scorecard?.result;
  const error = loadError?.attempt === loadAttempt ? loadError.error : null;
  // An unknown match will never have balls: stop trying to connect.
  const notFound = error?.status === 404;

  // The socket's callbacks read the latest values through refs, so it is not reopened per ball.
  const paused = simulator?.paused ?? false;
  const live = useRef({ lastSeq: 0, loaded: false, gameInProgress: false, paused: false, restored: false });
  useEffect(() => {
    live.current = { lastSeq: state.lastSeq, loaded: state.gameNo !== null, gameInProgress, paused, restored: state.restoredAt !== null };
  }, [state.lastSeq, state.gameNo, gameInProgress, paused, state.restoredAt]);

  // WebSocket: opened first (live only), so nothing falls between the REST load and the stream.
  useEffect(() => {
    if (notFound) return;
    const opts = () => ({
      backoffMs: optionsRef.current.backoffMs ?? DEFAULT_BACKOFF_MS,
      staleMs: optionsRef.current.staleMs ?? DEFAULT_STALE_MS,
      random: optionsRef.current.random ?? Math.random,
    });
    let socket: WebSocket | null = null;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let staleTimer: ReturnType<typeof setTimeout> | undefined;
    let waiting = false;
    let disposed = false;
    let opened = false;

    const armStale = () => {
      clearTimeout(staleTimer);
      staleTimer = setTimeout(() => {
        // A paused game is quiet on purpose: no reason to reconnect.
        if (live.current.gameInProgress && !live.current.paused) drop();
        else armStale();
      }, opts().staleMs);
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      clearTimeout(staleTimer);
      dispatch({ type: "connection", connection: "reconnecting" });
      const { backoffMs, random } = opts();
      const base = backoffMs[Math.min(attempt, backoffMs.length - 1)]!;
      attempt += 1;
      waiting = true;
      // Jitter: thousands of fans dropped by one restart must not all return in the same instant.
      retryTimer = setTimeout(connect, base / 2 + (random() * base) / 2);
    };

    // Give up on a socket at once: a dead connection can take long to report its close.
    function drop() {
      if (!socket) return;
      const old = socket;
      socket = null;
      old.onopen = old.onmessage = old.onclose = old.onerror = null;
      old.close();
      scheduleReconnect();
    }

    function connect() {
      waiting = false;
      if (disposed) return;
      const { lastSeq, loaded } = live.current;
      // After any ball, resume from it. Before the first load, live only: the REST load fills in the rest.
      const since = lastSeq > 0 ? lastSeq : loaded ? 0 : null;
      const ws = new WebSocket(wsUrl(matchId, since));
      socket = ws;
      ws.onopen = () => {
        attempt = 0;
        dispatch({ type: "connection", connection: "open" });
        armStale();
        if (opened) optionsRef.current.onReconnected?.();
        opened = true;
        // Showing saved data and the server is back: load the match again (this socket
        // already replays the balls missed since the saved ones).
        if (live.current.restored) setLoadAttempt((n) => n + 1);
      };
      ws.onmessage = (event: MessageEvent) => {
        armStale();
        let message: unknown;
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        const type = (message as { type?: unknown } | null)?.type;
        if (type === "chat") {
          optionsRef.current.onChat?.(message as ChatMessage);
          return;
        }
        if (type === "commentary") {
          optionsRef.current.onCommentary?.(message as CommentaryMessage);
          return;
        }
        if (type === "summary") {
          optionsRef.current.onSummary?.(message as SummaryMessage);
          return;
        }
        if (type === "simulator") {
          const notice = message as SimulatorNotice;
          live.current.paused = notice.paused;
          setSimulator(notice);
          return;
        }
        if (type !== "ball") return;
        const ball = message as BallMessage;
        live.current.lastSeq = Math.max(live.current.lastSeq, ball.seq);
        dispatch({ type: "ball", ball });
      };
      ws.onclose = () => {
        if (socket !== ws) return;
        socket = null;
        scheduleReconnect();
      };
    }

    const onOnline = () => {
      if (!waiting) return;
      clearTimeout(retryTimer);
      connect();
    };

    connect();
    window.addEventListener("online", onOnline);
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      clearTimeout(staleTimer);
      window.removeEventListener("online", onOnline);
      if (socket) {
        socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
        socket.close();
      }
    };
  }, [matchId, notFound]);

  // REST: which match and game this is.
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<ScorecardResponse>(`/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
      signal: controller.signal,
    })
      .then(({ match, gameNo }) => dispatch({ type: "match", match, gameNo }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const error = toApiError(err);
        // No network: show the game saved last time, if there is one.
        const saved = error.status === 0 ? loadSavedMatch(matchId) : null;
        if (saved) dispatch({ type: "restore", match: saved.match, gameNo: saved.gameNo, balls: saved.balls, savedAt: saved.savedAt });
        setLoadError({ attempt: loadAttempt, error });
      });
    return () => controller.abort();
  }, [matchId, loadAttempt]);

  // REST: the stored balls of the game on screen (on load, and when a new game starts).
  const { loadGame } = state;
  useEffect(() => {
    if (loadGame === null) return;
    const controller = new AbortController();
    (async () => {
      const balls: BallMessage[] = [];
      let since = 0;
      for (;;) {
        const page = await apiFetch<BallsResponse>(
          `/api/matches/${encodeURIComponent(matchId)}/balls?game=${loadGame}&since=${since}`,
          { signal: controller.signal },
        );
        balls.push(...page.balls);
        if (!page.hasMore || page.balls.length === 0) break;
        since = page.balls.at(-1)!.seq;
      }
      dispatch({ type: "gameBalls", gameNo: loadGame, balls });
    })().catch((err: unknown) => {
      if (controller.signal.aborted) return;
      setLoadError({ attempt: loadAttempt, error: toApiError(err) });
    });
    return () => controller.abort();
  }, [matchId, loadGame, loadAttempt]);

  const reload = useCallback(() => setLoadAttempt((n) => n + 1), []);

  // Save the game on screen for offline use, once it is loaded from the server, and on every ball.
  const { match, gameNo, balls, restoredAt } = state;
  useEffect(() => {
    if (match && gameNo !== null && loadGame === null && restoredAt === null) saveMatch({ match, gameNo, balls });
  }, [match, gameNo, balls, loadGame, restoredAt]);

  return {
    match: state.match,
    gameNo: state.gameNo,
    balls: state.balls,
    scorecard,
    connection: state.connection,
    /** Set while an admin has paused the match, with when it resumes on its own. */
    pause: simulator?.paused ? { resumesAt: simulator.resumesAt } : null,
    /** The match or the stored balls of the game on screen are still loading. */
    loading: state.gameNo === null || (state.loadGame !== null && !state.refreshing),
    // Offline with a saved game: shown instead of the error.
    error: restoredAt !== null ? null : error,
    /** Set while the screen shows the game saved for offline use (when it was saved). */
    offline: restoredAt !== null ? { savedAt: restoredAt } : null,
    notFound,
    reload,
  };
}

function toApiError(err: unknown): ApiError {
  return err instanceof ApiError ? err : new ApiError(0, NETWORK_ERROR_MESSAGE);
}
