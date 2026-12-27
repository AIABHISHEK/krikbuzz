import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCKED_TEXT, DISMISSED_TEXT } from "../src/live/useWicketAlerts";
import { renderApp } from "./helpers";
import { FakeWebSocket } from "./live-helpers";
import { matchRoutes } from "./match-routes";
import { setScreen } from "./screen";

const KEY_BYTES = Uint8Array.from({ length: 65 }, (_, i) => (i * 7) % 256);
const PUBLIC_KEY = btoa(String.fromCharCode(...KEY_BYTES)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

class FakeSubscription {
  unsubscribed = false;
  readonly manager: FakePushManager;
  readonly endpoint: string;
  readonly key: Uint8Array;
  constructor(manager: FakePushManager, endpoint: string, key: Uint8Array) {
    this.manager = manager;
    this.endpoint = endpoint;
    this.key = key;
  }
  get options() {
    return { applicationServerKey: this.key.buffer, userVisibleOnly: true };
  }
  toJSON() {
    return { endpoint: this.endpoint, expirationTime: null, keys: { p256dh: "BKeyFromTheBrowser", auth: "authSecret" } };
  }
  async unsubscribe() {
    this.unsubscribed = true;
    if (this.manager.subscription === this) this.manager.subscription = null;
    return true;
  }
}

/** The browser's push manager: one subscription for the whole site. */
class FakePushManager {
  subscription: FakeSubscription | null = null;
  subscribeCalls: PushSubscriptionOptionsInit[] = [];
  count = 0;
  async getSubscription() {
    return this.subscription;
  }
  async subscribe(options: PushSubscriptionOptionsInit) {
    this.subscribeCalls.push(options);
    this.count += 1;
    this.subscription = new FakeSubscription(this, `https://fcm.googleapis.com/fcm/send/device-${this.count}`, new Uint8Array(options.applicationServerKey as ArrayBuffer));
    return this.subscription;
  }
}

let pushManager: FakePushManager;
let permission: NotificationPermission;
let answer: NotificationPermission;
let asked: number;

function installPush({ registered = true, later = false } = {}) {
  pushManager = new FakePushManager();
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", {
    get permission() {
      return permission;
    },
    requestPermission: async () => {
      asked += 1;
      permission = answer;
      return answer;
    },
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: async () => (registered && !later ? { pushManager } : undefined),
      // First visit: the worker finishes installing after the page has loaded.
      ready: registered ? new Promise((resolve) => setTimeout(() => resolve({ pushManager }), later ? 50 : 0)) : new Promise(() => {}),
    },
  });
}

const keyRoute = { "GET /api/push/key": () => ({ body: { publicKey: PUBLIC_KEY } }) };

beforeEach(() => {
  FakeWebSocket.reset();
  vi.stubGlobal("WebSocket", FakeWebSocket);
  localStorage.setItem("krikbuzz.token", "test-token");
  permission = "default";
  answer = "granted";
  asked = 0;
});
afterEach(() => {
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

async function openMatch() {
  renderApp("/match/demo");
  return screen.findByRole("region", { name: "Wicket alerts" });
}

describe("Wicket alerts", () => {
  it("are hidden without push support, without the app's service worker, or with alerts off on the server", async () => {
    const fetchMock = matchRoutes({ extra: keyRoute });
    const { unmount } = renderApp("/match/demo");
    await screen.findByRole("tablist", { name: "Match sections" });
    expect(screen.queryByRole("region", { name: "Wicket alerts" })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain("/api/push/key");
    unmount();

    installPush({ registered: false });
    const second = renderApp("/match/demo");
    await screen.findByRole("tablist", { name: "Match sections" });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("region", { name: "Wicket alerts" })).not.toBeInTheDocument();
    second.unmount();

    installPush();
    matchRoutes({ extra: { "GET /api/push/key": () => ({ status: 404, body: { error: "Wicket alerts are off on this server" } }) } });
    renderApp("/match/demo");
    await screen.findByRole("tablist", { name: "Match sections" });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("region", { name: "Wicket alerts" })).not.toBeInTheDocument();
  });

  it("show up on a first visit once the app's service worker is installed", async () => {
    installPush({ later: true });
    matchRoutes({ extra: keyRoute });
    const region = await openMatch();
    expect(within(region).getByRole("button", { name: "Turn on" })).toBeInTheDocument();
  });

  it("asks signed-out fans to log in", async () => {
    installPush();
    localStorage.removeItem("krikbuzz.token");
    matchRoutes({ signedIn: false, extra: keyRoute });
    const region = await openMatch();
    expect(within(region).getByRole("link", { name: "Log in to turn on" })).toHaveAttribute("href", "/login");
  });

  it("turn on: asks for permission, subscribes with the server's key and tells the server", async () => {
    installPush();
    const fetchMock = matchRoutes({ extra: { ...keyRoute, "POST /api/matches/demo/push": () => ({ status: 201, body: { subscribed: true } }) } });
    const region = await openMatch();
    expect(within(region).getByText("Get a notification for every wicket in this match.")).toBeInTheDocument();
    expect(asked).toBe(0);

    await userEvent.click(within(region).getByRole("button", { name: "Turn on" }));
    await within(region).findByText("On for this match on this device.");
    expect(asked).toBe(1);
    expect(pushManager.subscribeCalls).toHaveLength(1);
    expect(pushManager.subscribeCalls[0]!.userVisibleOnly).toBe(true);
    expect([...new Uint8Array(pushManager.subscribeCalls[0]!.applicationServerKey as ArrayBuffer)]).toEqual([...KEY_BYTES]);

    const post = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/matches/demo/push" && init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({
      subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/device-1", expirationTime: null, keys: { p256dh: "BKeyFromTheBrowser", auth: "authSecret" } },
    });
    expect(new Headers(post[1]!.headers).get("Authorization")).toBe("Bearer test-token");
    expect(within(region).getByRole("button", { name: "Turn off" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("krikbuzz.alerts")!)).toEqual(["demo"]);
  });

  it("shows on when this browser already has alerts for the match", async () => {
    installPush();
    await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: KEY_BYTES.buffer });
    localStorage.setItem("krikbuzz.alerts", JSON.stringify(["demo"]));
    matchRoutes({ extra: keyRoute });
    const region = await openMatch();
    expect(within(region).getByText("On for this match on this device.")).toBeInTheDocument();
  });

  it("shows off when the browser's subscription has gone, even if the match was saved as on", async () => {
    installPush();
    localStorage.setItem("krikbuzz.alerts", JSON.stringify(["demo"]));
    matchRoutes({ extra: keyRoute });
    const region = await openMatch();
    expect(within(region).getByRole("button", { name: "Turn on" })).toBeInTheDocument();
  });

  it("turn off: tells the server, and drops the browser's subscription when no match is left", async () => {
    installPush();
    const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: KEY_BYTES.buffer });
    localStorage.setItem("krikbuzz.alerts", JSON.stringify(["demo"]));
    const fetchMock = matchRoutes({ extra: { ...keyRoute, "DELETE /api/matches/demo/push": () => ({ status: 204 }) } });
    const region = await openMatch();
    await userEvent.click(within(region).getByRole("button", { name: "Turn off" }));
    await within(region).findByRole("button", { name: "Turn on" });
    const del = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/matches/demo/push" && init?.method === "DELETE")!;
    expect(JSON.parse(String(del[1]!.body))).toEqual({ endpoint: sub.endpoint });
    expect(sub.unsubscribed).toBe(true);
    expect(localStorage.getItem("krikbuzz.alerts")).toBeNull();
  });

  it("turn off keeps the browser subscribed while another match still has alerts", async () => {
    installPush();
    const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: KEY_BYTES.buffer });
    localStorage.setItem("krikbuzz.alerts", JSON.stringify(["demo", "final"]));
    matchRoutes({ extra: { ...keyRoute, "DELETE /api/matches/demo/push": () => ({ status: 204 }) } });
    const region = await openMatch();
    await userEvent.click(within(region).getByRole("button", { name: "Turn off" }));
    await within(region).findByRole("button", { name: "Turn on" });
    expect(sub.unsubscribed).toBe(false);
    expect(JSON.parse(localStorage.getItem("krikbuzz.alerts")!)).toEqual(["final"]);
  });

  it("a subscription made for an old server key is replaced", async () => {
    installPush();
    const old = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(65).buffer });
    matchRoutes({ extra: { ...keyRoute, "POST /api/matches/demo/push": () => ({ status: 201, body: { subscribed: true } }) } });
    const region = await openMatch();
    await userEvent.click(within(region).getByRole("button", { name: "Turn on" }));
    await within(region).findByText("On for this match on this device.");
    expect(old.unsubscribed).toBe(true);
    expect(pushManager.subscription?.endpoint).toBe("https://fcm.googleapis.com/fcm/send/device-2");
  });

  it("explains blocked and dismissed permission prompts", async () => {
    installPush();
    answer = "default";
    matchRoutes({ extra: keyRoute });
    const region = await openMatch();
    await userEvent.click(within(region).getByRole("button", { name: "Turn on" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent(DISMISSED_TEXT);
    expect(pushManager.subscribeCalls).toHaveLength(0);

    answer = "denied";
    await userEvent.click(within(region).getByRole("button", { name: "Turn on" }));
    await within(region).findByText(BLOCKED_TEXT);
    expect(within(region).queryByRole("button")).not.toBeInTheDocument();
    expect(within(region).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows blocked straight away when notifications are already blocked", async () => {
    installPush();
    permission = "denied";
    matchRoutes({ extra: keyRoute });
    const region = await openMatch();
    expect(within(region).getByText(BLOCKED_TEXT)).toBeInTheDocument();
    expect(within(region).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the server's error and stays off when the server refuses", async () => {
    installPush();
    matchRoutes({ extra: { ...keyRoute, "POST /api/matches/demo/push": () => ({ status: 503, body: { error: "down" } }) } });
    const region = await openMatch();
    await userEvent.click(within(region).getByRole("button", { name: "Turn on" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent("Something went wrong on the server. Try again.");
    expect(within(region).getByRole("button", { name: "Turn on" })).toBeInTheDocument();
    expect(localStorage.getItem("krikbuzz.alerts")).toBeNull();
  });

  it("log out turns off this browser's alerts for every match", async () => {
    installPush();
    const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: KEY_BYTES.buffer });
    localStorage.setItem("krikbuzz.alerts", JSON.stringify(["demo", "final"]));
    const fetchMock = matchRoutes({ extra: { ...keyRoute, "DELETE /api/push": () => ({ status: 204 }) } });
    await openMatch();
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => expect(sub.unsubscribed).toBe(true));
    const del = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/push" && init?.method === "DELETE")!;
    expect(JSON.parse(String(del[1]!.body))).toEqual({ endpoint: sub.endpoint });
    // The token is already cleared, so the request carries the one the fan logged out with.
    expect(new Headers(del[1]!.headers).get("Authorization")).toBe("Bearer test-token");
    expect(localStorage.getItem("krikbuzz.token")).toBeNull();
    expect(localStorage.getItem("krikbuzz.alerts")).toBeNull();
    expect(await screen.findByRole("link", { name: "Log in to turn on" })).toBeInTheDocument();
  });

  it("log out still drops the subscription when the server can't be reached", async () => {
    installPush();
    const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: KEY_BYTES.buffer });
    localStorage.setItem("krikbuzz.alerts", JSON.stringify(["demo"]));
    matchRoutes({ extra: { ...keyRoute, "DELETE /api/push": () => Promise.reject(new TypeError("Failed to fetch")) } });
    await openMatch();
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => expect(sub.unsubscribed).toBe(true));
  });

  it("sits under Predict in the side column on a wide screen", async () => {
    setScreen(1280, 800);
    installPush();
    matchRoutes({ extra: keyRoute });
    const region = await openMatch();
    expect(screen.getByRole("complementary", { name: "Predict and fans" })).toContainElement(region);
  });
});
