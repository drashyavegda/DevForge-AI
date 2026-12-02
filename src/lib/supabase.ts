// ─────────────────────────────────────────────────────────────
// DevForge AI — Supabase server client
//
// SERVER-SIDE ONLY. This module is imported exclusively by store /
// engine / agents / API routes — never by client components. The
// service-role key bypasses RLS, so it must never reach the browser:
// there is no NEXT_PUBLIC_ prefix here on purpose.
//
// Required env (see .env.example):
//   SUPABASE_URL                 e.g. https://xxxx.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    server-only secret key
// ─────────────────────────────────────────────────────────────
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const SUPABASE_BUCKET = "devforge";

let client: SupabaseClient | null = null;

export function supabaseConfigured(): boolean {
  return !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
}

export function getSupabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY " +
        "(server-side environment variables) and apply supabase/migrations/0001_init.sql. " +
        "See README → “Supabase setup & Vercel deployment”."
    );
  }
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { "x-application-name": "devforge-ai" } },
  });
  return client;
}

/** Unwrap a PostgREST result or throw a readable error. */
export function orThrow<T>(result: { data: T | null; error: { message: string } | null }, context: string): T {
  if (result.error) throw new Error(`Supabase ${context}: ${result.error.message}`);
  return result.data as T;
}
