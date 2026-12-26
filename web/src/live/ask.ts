import type { AskResponse } from "../api/types";

/** Answered by the server's rules, without the AI; keep in step with the server's list. */
export const SUGGESTED_QUESTIONS = ["Who is the top scorer?", "Best bowling figures", "How many sixes?", "What do they need?"];

/** "From this game's scorecard, after 3.4 overs." (design system: AskMatch). */
export function sourceLine({ asOf }: AskResponse): string {
  if (asOf.overs === null) return "From this game's scorecard, before the first ball.";
  const whole = asOf.overs.replace(/\.0$/, "");
  const overs = `${whole} ${whole === "1" ? "over" : "overs"}`;
  return `From this game's scorecard, after ${overs}${asOf.innings === 2 ? " of the chase" : ""}.`;
}
