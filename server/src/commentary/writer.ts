import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import type { BallFacts } from "./facts.js";

/** Writes one commentary line for a ball. The line is checked by the guard before use. */
export interface CommentaryWriter {
  write(facts: BallFacts): Promise<string>;
}

const aiLine = z.object({ line: z.string() });

export const COMMENTARY_INSTRUCTION = `You are a live cricket commentator. Write one line of commentary for the single delivery described in the JSON facts.

Rules:
- Use only the facts. Every number you write must appear in the facts.
- Do not mention statistics, records, milestones, earlier balls, earlier overs or anything about the match before this ball.
- Do not describe the shot, the field, where the ball went or how it was bowled: the facts do not say.
- Name only the players in the facts.
- "over" is over.ball with overs counted from 0 ("4.2" is the 2nd ball of the 5th over). Write it as given, like "4.2", and never as "the fourth over".
- One sentence or two short ones, at most 25 words, plain text, no emoji, no hashtags.
- The feed already shows the over and "bowler to batter, outcome" next to your line, so do not just restate them: react to the ball, and bring in the score or the chase when it matters.
- Sound lively, like radio commentary, but stay accurate. Vary the wording.
Answer only with the JSON object.`;

/** Gemini commentary. No retries: past the timeout the ball gets its template line. */
export class GeminiWriter implements CommentaryWriter {
  private readonly ai: GoogleGenAI;

  constructor(
    apiKey: string,
    private readonly model: string,
    private readonly timeoutMs: number,
  ) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  async write(facts: BallFacts): Promise<string> {
    const interaction = await this.ai.interactions.create(
      {
        model: this.model,
        system_instruction: COMMENTARY_INSTRUCTION,
        input: JSON.stringify(facts),
        store: false,
        generation_config: { thinking_level: "minimal" },
        response_format: { type: "text", mime_type: "application/json", schema: z.toJSONSchema(aiLine) },
      },
      { signal: AbortSignal.timeout(this.timeoutMs), timeout_ms: this.timeoutMs, retries: { strategy: "none" } },
    );
    return aiLine.parse(JSON.parse(interaction.output_text ?? "")).line;
  }
}
