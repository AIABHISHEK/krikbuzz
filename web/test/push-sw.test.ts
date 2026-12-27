import { describe, expect, it } from "vitest";
import SOURCE from "../public/push-sw.js?raw";

type Handler = (event: Record<string, unknown>) => void;

/** Runs public/push-sw.js against a stand-in for the service worker's global scope. */
function loadWorker(openWindows: string[] = []) {
  const handlers: Record<string, Handler> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const focused: string[] = [];
  const opened: string[] = [];
  const self = {
    location: { origin: "https://krikbuzz.example" },
    addEventListener: (type: string, handler: Handler) => (handlers[type] = handler),
    registration: { showNotification: async (title: string, options: Record<string, unknown>) => void shown.push({ title, options }) },
    clients: {
      matchAll: async () => openWindows.map((url) => ({ url, focus: async () => void focused.push(url) })),
      openWindow: async (url: string) => void opened.push(url),
    },
  };
  // The worker script only uses `self` and URL.
  new Function("self", "URL", SOURCE)(self, URL);

  async function fire(type: string, event: Record<string, unknown>) {
    let work: Promise<unknown> = Promise.resolve();
    handlers[type]!({ ...event, waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  }
  const push = (data: unknown) => fire("push", { data: data === undefined ? null : { json: () => (typeof data === "string" ? JSON.parse(data) : data) } });
  const tap = (url: unknown) => {
    let closed = false;
    return fire("notificationclick", { notification: { data: { url }, close: () => (closed = true) } }).then(() => closed);
  };
  return { push, tap, shown, focused, opened };
}

describe("the push service worker", () => {
  it("shows the server's wicket alert, one per match", async () => {
    const sw = loadWorker();
    await sw.push({ title: "Wicket: Dev Marlow", body: "Leg before wicket, Kiran Holt. Coastal Cyclones 28/4 after 4.3 overs.", url: "/match/demo", tag: "wicket-demo" });
    expect(sw.shown).toEqual([
      {
        title: "Wicket: Dev Marlow",
        options: {
          body: "Leg before wicket, Kiran Holt. Coastal Cyclones 28/4 after 4.3 overs.",
          tag: "wicket-demo",
          renotify: true,
          icon: "/pwa-192x192.png",
          badge: "/pwa-64x64.png",
          data: { url: "/match/demo" },
        },
      },
    ]);
  });

  it("still shows a plain notification for a message it cannot read", async () => {
    const sw = loadWorker();
    await sw.push(undefined);
    await sw.push("not json{");
    await sw.push({ title: 3 });
    expect(sw.shown).toHaveLength(3);
    for (const n of sw.shown) {
      expect(n.title).toBe("Krikbuzz Live");
      expect(n.options).toMatchObject({ body: "A wicket fell in a match you follow.", data: { url: "/" } });
    }
  });

  it("never links outside the app's match pages", async () => {
    const sw = loadWorker();
    for (const url of ["https://evil.example/match/x", "//evil.example/match/x", "/admin", "javascript:alert(1)"]) {
      await sw.push({ title: "Wicket: X", body: "Run out.", url, tag: "t" });
    }
    expect(sw.shown.map((n) => n.options.data)).toEqual(Array(4).fill({ url: "/" }));
  });

  it("a tap focuses the match if it is open, otherwise opens it", async () => {
    const open = loadWorker(["https://krikbuzz.example/", "https://krikbuzz.example/match/demo"]);
    expect(await open.tap("/match/demo")).toBe(true);
    expect(open.focused).toEqual(["https://krikbuzz.example/match/demo"]);
    expect(open.opened).toEqual([]);

    const closed = loadWorker(["https://krikbuzz.example/"]);
    await closed.tap("/match/demo");
    expect(closed.opened).toEqual(["https://krikbuzz.example/match/demo"]);

    const odd = loadWorker();
    await odd.tap("//evil.example/x");
    expect(odd.opened).toEqual(["https://krikbuzz.example/"]);
  });
});
