import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

function makeClient(): SupabaseClient | null {
  if (!url || !anonKey || url.startsWith("your-") || anonKey.startsWith("your-")) {
    console.warn(
      "[Bloom or Bug] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are not set. " +
        "Scores will only be saved on this device."
    );
    return null;
  }
  try {
    return createClient(url, anonKey);
  } catch (err) {
    console.error("[Bloom or Bug] Could not create Supabase client:", err);
    return null;
  }
}

/** The Supabase client, or null when the backend isn't configured. */
export const supabase = makeClient();
