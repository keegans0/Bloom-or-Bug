/*
# Create scores and player_state tables (single-tenant, no auth)

1. New Tables
- `scores`: stores individual game results for the leaderboard.
  - `id` (uuid, primary key)
  - `player_name` (text, the name the user enters after a game)
  - `score` (integer, final score)
  - `best_combo` (integer, longest combo achieved)
  - `avg_reaction_ms` (integer, average reaction time in ms)
  - `accuracy_pct` (integer, accuracy percentage)
  - `created_at` (timestamptz, when the score was recorded)
- `player_state`: stores per-user persistent data so the game restores when they return.
  - `id` (uuid, primary key, also serves as the client-generated player ID)
  - `player_name` (text, last used name, pre-filled next time)
  - `best_score` (integer, highest score ever achieved by this player)
  - `total_games` (integer, number of games played)
  - `settings` (jsonb, saved audio settings: musicVolume, sfxVolume, muted)
  - `updated_at` (timestamptz, last time the state was saved)

2. Security
- Enable RLS on both tables.
- Allow anon + authenticated full CRUD — this is a single-tenant public game with no sign-in,
  so all data is intentionally shared/public (leaderboard is visible to everyone).

3. Indexes
- `scores_score_desc_idx` on `scores(score DESC)` for fast leaderboard queries.
- `scores_created_at_desc_idx` on `scores(created_at DESC)` for recent scores.
- `player_state_id_idx` on `player_state(id)` for lookups by player ID.
*/

CREATE TABLE IF NOT EXISTS scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  player_name text NOT NULL,
  score integer NOT NULL DEFAULT 0,
  best_combo integer NOT NULL DEFAULT 0,
  avg_reaction_ms integer NOT NULL DEFAULT 0,
  accuracy_pct integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE scores ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_scores" ON scores;
CREATE POLICY "anon_select_scores" ON scores FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_scores" ON scores;
CREATE POLICY "anon_insert_scores" ON scores FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_scores" ON scores;
CREATE POLICY "anon_update_scores" ON scores FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_scores" ON scores;
CREATE POLICY "anon_delete_scores" ON scores FOR DELETE
  TO anon, authenticated USING (true);

CREATE INDEX IF NOT EXISTS scores_score_desc_idx ON scores (score DESC);
CREATE INDEX IF NOT EXISTS scores_created_at_desc_idx ON scores (created_at DESC);

CREATE TABLE IF NOT EXISTS player_state (
  id uuid PRIMARY KEY,
  player_name text NOT NULL DEFAULT '',
  best_score integer NOT NULL DEFAULT 0,
  total_games integer NOT NULL DEFAULT 0,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE player_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_player_state" ON player_state;
CREATE POLICY "anon_select_player_state" ON player_state FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_player_state" ON player_state;
CREATE POLICY "anon_insert_player_state" ON player_state FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_player_state" ON player_state;
CREATE POLICY "anon_update_player_state" ON player_state FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_player_state" ON player_state;
CREATE POLICY "anon_delete_player_state" ON player_state FOR DELETE
  TO anon, authenticated USING (true);

CREATE INDEX IF NOT EXISTS player_state_id_idx ON player_state (id);
