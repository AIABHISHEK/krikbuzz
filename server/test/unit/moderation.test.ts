import { describe, expect, it, vi } from "vitest";
import { LayeredModerator, WordFilter, type AiJudge } from "../../src/chat/moderation.js";

const filter = new WordFilter();

describe("WordFilter", () => {
  it.each(["you f*ck off", "fuuuck this", "sh1t bowling", "you bastard"])("blocks %s", (text) => {
    expect(filter.blocks(text)).toBe(true);
  });

  it.each(["What a shot!", "Scunthorpe fans here", "assassin of a bowler", "hit it hard", "worst bowling ever"])(
    "allows %s",
    (text) => {
      expect(filter.blocks(text)).toBe(false);
    },
  );
});

describe("LayeredModerator", () => {
  const judge = (verdict: Awaited<ReturnType<AiJudge["judge"]>>): AiJudge => ({ judge: vi.fn(async () => verdict) });

  it("blocks with the filter without asking the AI", async () => {
    const ai = judge({ allowed: true, category: "none" });
    const verdict = await new LayeredModerator(filter, ai).check("sh1t bowling");
    expect(verdict).toEqual({ allowed: false, by: "filter", category: "abuse" });
    expect(ai.judge).not.toHaveBeenCalled();
  });

  it("asks the AI about what the filter passes", async () => {
    const ai = judge({ allowed: false, category: "threat" });
    expect(await new LayeredModerator(filter, ai).check("I will find you")).toEqual({
      allowed: false,
      by: "ai",
      category: "threat",
    });
    expect(ai.judge).toHaveBeenCalledWith("I will find you");
  });

  it("lets the filter decide when the AI fails or is slow, and logs it", async () => {
    const log = vi.fn();
    const ai: AiJudge = { judge: async () => Promise.reject(new Error("The operation was aborted due to timeout")) };
    const moderator = new LayeredModerator(filter, ai, log);
    expect(await moderator.check("great over")).toEqual({ allowed: true, by: "filter-fallback", category: "none" });
    expect(await moderator.check("sh1t bowling")).toMatchObject({ allowed: false, by: "filter" });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("AI unavailable"));
  });

  it("uses the filter alone when no AI is configured", async () => {
    const moderator = new LayeredModerator(filter, null);
    expect((await moderator.check("great over")).allowed).toBe(true);
    expect((await moderator.check("you bastard")).allowed).toBe(false);
  });
});
