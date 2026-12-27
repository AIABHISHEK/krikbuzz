import { oversText } from "@scoring";
import type { SimulatorStatus } from "../api/types";

/** The speeds offered; the server accepts 500 ms to 3 s between balls. */
export const SPEEDS = [
  { label: "Fast", detail: "every 0.5 s", intervalMs: 500 },
  { label: "Quick", detail: "every 2 s", intervalMs: 2000 },
  { label: "Normal", detail: "every 3 s", intervalMs: 3000 },
] as const;

/** "10:05", in the viewer's own time zone. */
export const clockTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const seconds = (ms: number) => `${ms / 1000} ${ms === 1000 ? "second" : "seconds"}`;

/** One line on what the demo match is doing now. */
export function statusLine(s: SimulatorStatus): string {
  if (!s.leader) return "The simulator is starting on this server. The controls work once it is running.";
  const where = s.gameOver
    ? `Game ${s.gameNo} is over; the next one starts in a moment.`
    : `Game ${s.gameNo}, ${s.innings === 2 ? "2nd" : "1st"} innings: ${s.score} after ${oversText(s.overs ?? "0.0")}.`;
  if (s.paused) return `Paused. ${where}${s.resumesAt ? ` Play resumes on its own at ${clockTime(s.resumesAt)}.` : ""}`;
  return `Playing, a ball every ${seconds(s.intervalMs)}. ${where}`;
}
