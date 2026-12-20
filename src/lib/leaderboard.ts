import { supabase } from "@/lib/supabase";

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

type LocalEntry = LeaderboardEntry & { pending: boolean };

const LOCAL_KEY = "bloom-local-scores";
const LIMIT = 10;
const COLUMNS = "id, player_name, score, best_combo, accuracy_pct, avg_reaction_ms, created_at";

function readLocal(): LocalEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocal(entries: LocalEntry[]) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(entries.slice(-200)));
  } catch {
    /* storage full or disabled: nothing more we can do */
  }
}

function topOf<T extends { score: number }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => b.score - a.score).slice(0, LIMIT);
}

function errorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
}

/** Clean up a player name: trimmed, collapsed whitespace, max 12 chars. */
export function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, 12);
}

export type SubmitResult = {
  entry: LeaderboardEntry;
  online: boolean;
  error?: string;
};

/**
 * Save a score. Tries the online leaderboard first; if that fails (backend not
 * configured, network down, table missing, ...) the score is kept on this device
 * and uploaded automatically the next time the leaderboard loads.
 */
export async function submitScore(score: NewScore): Promise<SubmitResult> {
  const row = { ...score, player_name: cleanName(score.player_name) || "Anonymous" };

  if (supabase) {
    try {
      const { data, error } = await supabase.from("scores").insert(row).select(COLUMNS).single();
      if (error) throw error;
      const entry = data as LeaderboardEntry;
      writeLocal([...readLocal(), { ...entry, pending: false }]);
      return { entry, online: true };
    } catch (err) {
      console.error("[Bloom or Bug] Online score save failed:", err);
      const entry = saveLocally(row);
      return { entry, online: false, error: errorMessage(err) };
    }
  }

  return { entry: saveLocally(row), online: false, error: "Online leaderboard is not configured." };
}

function saveLocally(row: NewScore): LeaderboardEntry {
  const entry: LocalEntry = {
    ...row,
    id: crypto.randomUUID(),
    created_at: new Date().toISOString(),
    pending: true,
  };
  writeLocal([...readLocal(), entry]);
  return entry;
}

/** Upload any scores that were saved locally while offline. */
async function flushPending() {
  if (!supabase) return;
  const local = readLocal();
  const pending = local.filter((e) => e.pending);
  if (!pending.length) return;
  const { error } = await supabase.from("scores").insert(
    pending.map(({ player_name, score, best_combo, accuracy_pct, avg_reaction_ms, created_at }) => ({
      player_name,
      score,
      best_combo,
      accuracy_pct,
      avg_reaction_ms,
      created_at,
    }))
  );
  if (!error) writeLocal(local.map((e) => ({ ...e, pending: false })));
}

export type LeaderboardResult = {
  entries: LeaderboardEntry[];
  online: boolean;
};

/** Top scores: the global board when reachable, otherwise this device's scores. */
export async function fetchTopScores(): Promise<LeaderboardResult> {
  if (supabase) {
    try {
      await flushPending().catch(() => {});
      const { data, error } = await supabase
        .from("scores")
        .select(COLUMNS)
        .order("score", { ascending: false })
        .limit(LIMIT);
      if (error) throw error;
      return { entries: (data ?? []) as LeaderboardEntry[], online: true };
    } catch (err) {
      console.error("[Bloom or Bug] Could not load online leaderboard:", err);
    }
  }
  return { entries: topOf(readLocal()), online: false };
}
