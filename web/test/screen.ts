import { act } from "@testing-library/react";

/**
 * A screen size for `matchMedia`, so tests choose the phone or desktop layout. jsdom's
 * own matchMedia uses a 1024px window; tests start on a 390 x 844 phone instead.
 */
const screen = { width: 390, height: 844 };
const lists = new Set<{ query: string; matches: boolean; fire: () => void }>();

function matches(query: string): boolean {
  return query.split(/\s+and\s+/).every((part) => {
    const m = /\((min|max)-(width|height):\s*(\d+)px\)/.exec(part);
    if (!m) return false;
    const value = screen[m[2] as "width" | "height"];
    return m[1] === "min" ? value >= Number(m[3]) : value <= Number(m[3]);
  });
}

function matchMedia(query: string): MediaQueryList {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const list = {
    query,
    get matches() {
      return matches(query);
    },
    fire: () => listeners.forEach((l) => l({ matches: matches(query), media: query } as MediaQueryListEvent)),
  };
  lists.add(list);
  return {
    media: query,
    get matches() {
      return list.matches;
    },
    onchange: null,
    addEventListener: (_: string, l: (event: MediaQueryListEvent) => void) => listeners.add(l),
    removeEventListener: (_: string, l: (event: MediaQueryListEvent) => void) => listeners.delete(l),
    addListener: (l: (event: MediaQueryListEvent) => void) => listeners.add(l),
    removeListener: (l: (event: MediaQueryListEvent) => void) => listeners.delete(l),
    dispatchEvent: () => false,
  } as unknown as MediaQueryList;
}

export function installScreen() {
  screen.width = 390;
  screen.height = 844;
  lists.clear();
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: matchMedia });
}

/** Resizes the screen and tells every media query list, like a browser window resize. */
export function setScreen(width: number, height = screen.height) {
  act(() => {
    screen.width = width;
    screen.height = height;
    lists.forEach((l) => l.fire());
  });
}
