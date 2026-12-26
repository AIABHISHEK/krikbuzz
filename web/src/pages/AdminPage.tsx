import { useState } from "react";
import { Link, useLocation } from "react-router";
import { useAuth } from "../auth/context";
import { EmptyState, ErrorBanner, SkeletonRows } from "../components/Status";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { SPEEDS, statusLine } from "../live/simulator";
import { useSimulatorAdmin } from "../live/useSimulatorAdmin";

const DEMO_MATCH_ID = "demo";

function SimulatorPanel({ matchId }: { matchId: string }) {
  const { status, loadError, reload, busy, actionError, send } = useSimulatorAdmin(matchId);
  const [confirmRestart, setConfirmRestart] = useState(false);

  if (!status) {
    return loadError ? (
      <ErrorBanner message={loadError.message} onRetry={reload} />
    ) : (
      <SkeletonRows label="Loading the simulator" rows={3} />
    );
  }
  const disabled = busy !== null || !status.leader;

  return (
    <section className="kb-admin" aria-labelledby="admin-sim-heading">
      <h2 className="kb-heading" id="admin-sim-heading">
        Demo match simulator
      </h2>
      {loadError && <ErrorBanner message={loadError.message} onRetry={reload} />}
      <p className="kb-admin__status" role="status">
        {statusLine(status)}
      </p>
      {actionError && (
        <p className="kb-admin__error" role="alert">
          {actionError}
        </p>
      )}

      <div className="kb-admin__row">
        {status.paused ? (
          <button className="kb-button kb-button--primary" type="button" disabled={disabled} onClick={() => void send({ action: "resume" })}>
            {busy === "resume" ? "Resuming…" : "Resume"}
          </button>
        ) : (
          <button className="kb-button kb-button--primary" type="button" disabled={disabled} onClick={() => void send({ action: "pause" })}>
            {busy === "pause" ? "Pausing…" : "Pause"}
          </button>
        )}
      </div>
      <p className="kb-admin__hint">A pause ends on its own after 5 minutes, so the demo never stays stopped.</p>

      <div className="kb-admin__speeds" role="radiogroup" aria-label="Speed: time between balls">
        {SPEEDS.map((speed) => (
          <button
            key={speed.intervalMs}
            className="kb-speed"
            type="button"
            role="radio"
            aria-checked={status.intervalMs === speed.intervalMs}
            disabled={disabled}
            onClick={() => void send({ action: "speed", intervalMs: speed.intervalMs })}
          >
            <span className="kb-speed__label">{speed.label}</span>
            <span className="kb-speed__detail">{speed.detail}</span>
          </button>
        ))}
      </div>

      {confirmRestart ? (
        <div className="kb-admin__confirm" role="group" aria-label="Confirm restart">
          <p>
            End game {status.gameNo} now and start game {status.gameNo + 1}? Predictions for overs not yet bowled
            won't be scored.
          </p>
          <div className="kb-admin__row">
            <button
              className="kb-button kb-button--primary"
              type="button"
              disabled={disabled}
              onClick={() => void send({ action: "restart" }).then(() => setConfirmRestart(false))}
            >
              {busy === "restart" ? "Restarting…" : "Restart game"}
            </button>
            <button className="kb-button kb-button--quiet" type="button" onClick={() => setConfirmRestart(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="kb-admin__row">
          <button className="kb-button kb-button--secondary" type="button" disabled={disabled} onClick={() => setConfirmRestart(true)}>
            Restart game
          </button>
        </div>
      )}

      <p>
        <Link to={`/match/${matchId}`}>Watch the match</Link>
      </p>
    </section>
  );
}

/** Admin controls for the demo match. The server checks the role on every request too. */
export function AdminPage() {
  const { state } = useAuth();
  const location = useLocation();
  useDocumentTitle("Match admin");

  if (state.status === "loading") return <SkeletonRows label="Loading" rows={2} />;
  if (state.status === "signedOut") {
    return (
      <div className="page">
        <EmptyState title="Log in as an admin" level={1}>
          This page controls the demo match.{" "}
          <Link to="/login" state={{ from: location.pathname }}>
            Log in
          </Link>
        </EmptyState>
      </div>
    );
  }
  if (state.user.role !== "admin") {
    return (
      <div className="page">
        <EmptyState title="Admins only" level={1}>
          This page controls the demo match, and your account is a fan account. <Link to="/">See all matches</Link>
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="page">
      <h1 className="kb-heading">Match admin</h1>
      <SimulatorPanel matchId={DEMO_MATCH_ID} />
    </div>
  );
}
