/**
 * Fictional teams and players for the demo match. None of these are real cricketers,
 * so nothing the app (or the AI) says about them can misstate a real person's record.
 */
export interface Team {
  name: string;
  short: string;
  /** Batting order, 11 players. The last 5 bowl. */
  players: readonly string[];
}

export const BOWLERS_PER_SIDE = 5;

export function bowlersOf(team: Team): readonly string[] {
  return team.players.slice(-BOWLERS_PER_SIDE);
}

export const DEMO_TEAMS: readonly [Team, Team] = [
  {
    name: "Coastal Cyclones",
    short: "CYC",
    players: [
      "Arin Vale",
      "Kabir Stone",
      "Dev Marlow",
      "Ishan Brook",
      "Tarun Gale",
      "Neel Ashby",
      "Omar Quill",
      "Ravi Thorne",
      "Sami Frost",
      "Yash Corder",
      "Zane Ruskin",
    ],
  },
  {
    name: "Highland Hawks",
    short: "HAW",
    players: [
      "Aditya Fenn",
      "Bram Kessler",
      "Chetan Lowe",
      "Dhruv Merrin",
      "Eli Varga",
      "Farhan Doyle",
      "Gautam Reece",
      "Hari Pell",
      "Ivan Sorley",
      "Jai Wrenford",
      "Kiran Holt",
    ],
  },
];
