import type { BallFacts } from "./facts.js";

const runs = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;

/** Picks a wording by seq, so the same outcome does not read the same every time. */
const pick = (seq: number, options: readonly string[]) => options[seq % options.length]!;

function wicketLine(f: BallFacts, seq: number): string {
  const out = f.wicket!.player_out;
  const score = situation(f);
  switch (f.wicket!.kind) {
    case "bowled":
      return `OUT! ${f.bowler} bowls ${out}. ${score}`;
    case "caught":
      return pick(seq, [`OUT! ${out} is caught off ${f.bowler}. ${score}`, `Caught! ${f.bowler} has ${out}. ${score}`]);
    case "lbw":
      return `OUT! ${out} is lbw to ${f.bowler}. ${score}`;
    case "stumped":
      return `OUT! ${out} is stumped off ${f.bowler}. ${score}`;
    case "hit wicket":
      return `OUT! ${out} is out hit wicket off ${f.bowler}. ${score}`;
    case "run out":
      return `Run out! ${out} has to go. ${score}`;
  }
}

function extrasLine(f: BallFacts): string {
  const { type, runs: n } = f.extras!;
  switch (type) {
    case "wide":
      return n > 1 ? `Wide from ${f.bowler}, and ${runs(n)} come off it.` : `Wide from ${f.bowler}.`;
    case "noball":
      return f.runs_off_bat > 0
        ? `No-ball from ${f.bowler}, and ${f.batter} adds ${runs(f.runs_off_bat)} off the bat.`
        : `No-ball from ${f.bowler}.`;
    case "bye":
      return `${n === 1 ? "A bye" : `${n} byes`} off ${f.bowler}.`;
    case "legbye":
      return `${n === 1 ? "A leg bye" : `${n} leg byes`} off ${f.bowler}.`;
  }
}

/** The score after the ball, plus what is needed in a chase: "Highland Hawks 21/3, 20 needed off 8." */
function situation(f: BallFacts): string {
  const score = `${f.batting_team} ${f.score_after_ball}`;
  if (!f.chase) return `${score}.`;
  if (f.chase.runs_needed === 0) return `${f.batting_team} have won it.`;
  if (f.chase.balls_left === 0) return `${score}.`;
  const balls = f.chase.balls_left === 1 ? "1 ball" : `${f.chase.balls_left} balls`;
  return `${score}, ${runs(f.chase.runs_needed)} needed off ${balls}.`;
}

/**
 * A plain line built only from the facts. Used when the AI is off, slow, failing, or
 * its line does not pass the guard, so every ball still gets commentary. The feed
 * already shows "bowler to batter, outcome", so the line adds the score and the chase.
 */
export function templateLine(f: BallFacts, seq: number): string {
  if (f.wicket) return wicketLine(f, seq);
  const now = situation(f);
  if (f.extras) return `${extrasLine(f)} ${now}`;
  const b = f.batter;
  switch (f.runs_off_bat) {
    case 0:
      return pick(seq, [`Dot ball. ${now}`, `No run. ${now}`]);
    case 4:
      return pick(seq, [`FOUR! ${b} finds the boundary. ${now}`, `FOUR! ${b} beats the field. ${now}`]);
    case 6:
      return pick(seq, [`SIX! ${b} clears the rope. ${now}`, `SIX! Maximum for ${b}. ${now}`]);
    default:
      return pick(seq, [`${runs(f.runs_off_bat)} for ${b}. ${now}`, `${b} takes ${runs(f.runs_off_bat)}. ${now}`]);
  }
}
