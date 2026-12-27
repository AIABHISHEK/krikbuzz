import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import type { SummaryFacts } from "./facts.js";

const aiSummary = z.object({ summary: z.string(), highlights: z.array(z.string()).length(3) });
export type AiSummary = z.infer<typeof aiSummary>;

/** Writes one innings summary from its facts. The result is checked by the guard before use. */
export interface SummaryWriter {
  write(facts: SummaryFacts): Promise<AiSummary>;
}

export const SUMMARY_INSTRUCTION = `You write the summary of one finished innings of a cricket game, from the JSON facts given.

Write:
- "summary": at most 200 characters on how the innings went, with the score and overs. After the 2nd innings, start with "result" as its own sentence, word for word, then the score.
- "highlights": exactly 3 short sentences, each at most 140 characters, each one a different item from "candidates". Pick the 3 most interesting and reword them in a lively, plain way, keeping every number and name exactly as written.

Rules:
- Use only the facts. Every number you write must appear in the facts exactly as given. Do not add, subtract or work anything out yourself.
- Name only players and teams in the facts.
- "overs" like "3.4" mean 3 overs and 4 balls.
- Plain text, no markdown, no emoji.
Answer only with the JSON object.`;

/** Gemini summaries. No retries: past the timeout the template summary is used. */
export class GeminiSummaryWriter implements SummaryWriter {
  private readonly ai: GoogleGenAI;

  constructor(
    apiKey: string,
    private readonly model: string,
    private readonly timeoutMs: number,
  ) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  async write(facts: SummaryFacts): Promise<AiSummary> {
    const interaction = await this.ai.interactions.create(
      {
        model: this.model,
        system_instruction: SUMMARY_INSTRUCTION,
        input: JSON.stringify(facts),
        store: false,
        generation_config: { thinking_level: "minimal" },
        response_format: { type: "text", mime_type: "application/json", schema: z.toJSONSchema(aiSummary) },
      },
      { signal: AbortSignal.timeout(this.timeoutMs), timeout_ms: this.timeoutMs, retries: { strategy: "none" } },
    );
    return aiSummary.parse(JSON.parse(interaction.output_text ?? ""));
  }
}
