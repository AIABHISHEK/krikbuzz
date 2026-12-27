// Wicket alerts with Web Push. The browser's own push service delivers them; the server
// only needs this browser's subscription (an address on that service plus keys).
import { ApiError, apiFetch } from "../api/client";

/** Match ids this browser gets wicket alerts for. The browser has one subscription for all. */
const KEY = "krikbuzz.alerts";

export function alertMatches(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function setAlertMatches(ids: readonly string[]): void {
  try {
    if (ids.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    // Private mode or full storage: alerts still work until the page closes.
  }
}

/** Push needs a service worker, the Push API and notifications (iPhone: only once installed). */
export function pushSupported(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/**
 * The app's service worker, or null (development server: there is none). On a first
 * visit it is still being installed, so wait for it a little.
 */
export async function pushRegistration(waitMs = 5000): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  const now = await navigator.serviceWorker.getRegistration().catch(() => undefined);
  if (now) return now;
  if (waitMs <= 0 || !navigator.serviceWorker.ready) return null;
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>((resolve) => setTimeout(() => resolve(null), waitMs))]);
}

/** The server's public key, or null when wicket alerts are off on the server. */
export async function serverKey(): Promise<string | null> {
  try {
    return (await apiFetch<{ publicKey: string }>("/api/push/key")).publicKey;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

export class AlertsBlocked extends Error {}

/** Asks for permission if needed, subscribes this browser and tells the server. */
export async function turnOnAlerts(matchId: string, registration: ServiceWorkerRegistration, publicKey: string): Promise<void> {
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") throw new AlertsBlocked(permission);
  const key = keyBytes(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  // A subscription made for another server key (the key was changed) cannot be used.
  if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/push`, { body: { subscription: subscription.toJSON() } });
  setAlertMatches([...alertMatches(), matchId]);
}

/** Stops alerts for this match; with no match left, the browser's subscription goes too. */
export async function turnOffAlerts(matchId: string, registration: ServiceWorkerRegistration): Promise<void> {
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/push`, { method: "DELETE", body: { endpoint: subscription.endpoint } });
  }
  const rest = alertMatches().filter((id) => id !== matchId);
  setAlertMatches(rest);
  if (subscription && rest.length === 0) await subscription.unsubscribe();
}

/**
 * On log out: this browser's alerts belong to the fan who turned them on. The browser
 * unsubscribes even if the server cannot be reached; the server then drops the address
 * the first time the push service says it is gone.
 */
export async function turnOffAllAlerts(token: string): Promise<void> {
  const hadAlerts = alertMatches().length > 0;
  setAlertMatches([]);
  if (!hadAlerts) return;
  const subscription = await (await pushRegistration(0))?.pushManager.getSubscription();
  if (!subscription) return;
  await apiFetch("/api/push", { method: "DELETE", body: { endpoint: subscription.endpoint }, token }).catch(() => {});
  await subscription.unsubscribe().catch(() => false);
}
