import { useCallback, useEffect, useState } from "react";
import { ApiError, NETWORK_ERROR_MESSAGE } from "../api/client";
import { AlertsBlocked, alertMatches, pushRegistration, serverKey, turnOffAlerts, turnOnAlerts } from "./push";

export type AlertsStatus =
  /** No push here (browser, development server) or alerts off on the server: show nothing. */
  | "hidden"
  | "checking"
  | "off"
  | "on"
  /** The fan blocked notifications for this site. */
  | "blocked";

export const BLOCKED_TEXT = "Notifications are blocked for this site. Allow them in your browser settings to get wicket alerts.";
export const DISMISSED_TEXT = "Allow notifications when your browser asks, to get wicket alerts.";

interface Setup {
  registration: ServiceWorkerRegistration;
  publicKey: string;
}

/** The "Wicket alerts" toggle for one match. */
export function useWicketAlerts(matchId: string, signedIn: boolean) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [status, setStatus] = useState<AlertsStatus>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void (async () => {
      const registration = await pushRegistration();
      const publicKey = registration ? await serverKey().catch(() => null) : null;
      if (!current) return;
      if (!registration || !publicKey) {
        setStatus("hidden");
        return;
      }
      setSetup({ registration, publicKey });
      if (Notification.permission === "denied") {
        setStatus("blocked");
        return;
      }
      const subscription = await registration.pushManager.getSubscription().catch(() => null);
      if (current) setStatus(subscription && alertMatches().includes(matchId) ? "on" : "off");
    })();
    return () => {
      current = false;
    };
    // A new login on this browser starts from what this browser has, so check again.
  }, [matchId, signedIn]);

  const turnOn = useCallback(async () => {
    if (!setup) return;
    setBusy(true);
    setError(null);
    try {
      await turnOnAlerts(matchId, setup.registration, setup.publicKey);
      setStatus("on");
    } catch (err) {
      if (err instanceof AlertsBlocked) {
        if (err.message === "denied") setStatus("blocked");
        else setError(DISMISSED_TEXT);
      } else setError(err instanceof ApiError ? err.message : "Couldn't turn on wicket alerts. Try again.");
    } finally {
      setBusy(false);
    }
  }, [matchId, setup]);

  const turnOff = useCallback(async () => {
    if (!setup) return;
    setBusy(true);
    setError(null);
    try {
      await turnOffAlerts(matchId, setup.registration);
      setStatus("off");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : NETWORK_ERROR_MESSAGE);
    } finally {
      setBusy(false);
    }
  }, [matchId, setup]);

  return { status, busy, error, turnOn, turnOff };
}
