import { Link, useLocation } from "react-router";
import { BLOCKED_TEXT, type useWicketAlerts } from "../../live/useWicketAlerts";

/** A notification on this device for every wicket in the match. */
export function WicketAlerts({ alerts, signedIn }: { alerts: ReturnType<typeof useWicketAlerts>; signedIn: boolean }) {
  const location = useLocation();
  const { status, busy, error } = alerts;
  if (status === "hidden" || status === "checking") return null;
  const on = status === "on";

  return (
    <section className="kb-alerts" aria-labelledby="alerts-heading">
      <div className="kb-alerts__row">
        <div>
          <h2 className="kb-alerts__title" id="alerts-heading">
            Wicket alerts
          </h2>
          <p className="kb-alerts__text" aria-live="polite">
            {on ? "On for this match on this device." : "Get a notification for every wicket in this match."}
          </p>
        </div>
        {!signedIn ? (
          <Link className="kb-button kb-button--secondary" to="/login" state={{ from: location.pathname }}>
            Log in to turn on
          </Link>
        ) : status === "blocked" ? null : (
          <button
            className="kb-button kb-button--secondary"
            type="button"
            disabled={busy}
            onClick={() => void (on ? alerts.turnOff() : alerts.turnOn())}
          >
            {busy ? (on ? "Turning off…" : "Turning on…") : on ? "Turn off" : "Turn on"}
          </button>
        )}
      </div>
      {status === "blocked" && signedIn && <p className="kb-alerts__text">{BLOCKED_TEXT}</p>}
      {error && (
        <p className="kb-alerts__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
