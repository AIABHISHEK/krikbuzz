import { config } from "../config.js";
import { MatchSimulator } from "./simulator.js";
import { DEMO_TEAMS } from "./teams.js";

export const DEMO_MATCH_ID = "demo";

/** The always-live demo match (id "demo"), looping forever. */
export function createDemoSimulator(): MatchSimulator {
  return new MatchSimulator({
    matchId: DEMO_MATCH_ID,
    title: `${DEMO_TEAMS[0].name} vs ${DEMO_TEAMS[1].name}`,
    teams: DEMO_TEAMS,
    oversPerInnings: config.simulator.demoOvers,
    intervalMs: config.simulator.intervalMs,
    gapBetweenGamesMs: config.simulator.gapBetweenGamesMs,
    lockRetryMs: config.simulator.lockRetryMs,
  });
}
