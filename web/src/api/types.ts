// Shapes returned by the Krikbuzz API (see the root README's API table).

export type Role = "fan" | "admin";

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export type MatchStatus = "scheduled" | "live" | "completed";

export interface Match {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  oversPerInnings: number;
  currentGame: number;
}

/** The parts of a scorecard innings the web app reads so far. */
export interface InningsSummary {
  innings: 1 | 2;
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
}

export interface ScorecardResponse {
  match: Match;
  gameNo: number;
  scorecard: {
    oversPerInnings: number;
    innings: InningsSummary[];
    result: { winner: string | null; summary: string } | null;
  };
}
