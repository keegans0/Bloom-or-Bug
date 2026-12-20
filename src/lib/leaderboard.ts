export type LeaderboardEntry = {
  id: string;
  player_name: string;
  score: number;
  best_combo: number;
  accuracy_pct: number;
  avg_reaction_ms: number;
  created_at: string;
};

export type NewScore = Omit<LeaderboardEntry, "id" | "created_at">;

// Scores are kept in this browser's localStorage (one leaderboard per device).
const LOCAL_KEY = "bloom-local-scores";
const LIMIT = 10;
const MAX_STORED = 200;

function readLocal(): LeaderboardEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocal(entries: LeaderboardEntry[]) {
  try {
    // Keep the highest scores if we ever hit the cap.
    const kept = [...entries].sort((a, b) => b.score - a.score).slice(0, MAX_STORED);
    localStorage.setItem(LOCAL_KEY, JSON.stringify(kept));
  } catch {
    /* storage full or disabled: nothing more we can do */
  }
}

/** Clean up a player name: trimmed, collapsed whitespace, max 12 chars. */
export function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, 12);
}

/** Save a score under the player's name on this device. */
export function submitScore(score: NewScore): LeaderboardEntry {
  const entry: LeaderboardEntry = {
    ...score,
    player_name: cleanName(score.player_name) || "Anonymous",
    id: crypto.randomUUID(),
    created_at: new Date().toISOString(),
  };
  writeLocal([...readLocal(), entry]);
  return entry;
}

/** Top scores saved on this device, highest first. */
export function fetchTopScores(): LeaderboardEntry[] {
  return [...readLocal()].sort((a, b) => b.score - a.score).slice(0, LIMIT);
}
