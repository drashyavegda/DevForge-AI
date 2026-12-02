import { NextResponse } from "next/server";

// ─────────────────────────────────────────────────────────────
// Meaningful API error responses.
//
// Every route handler wraps its body in try/catch and funnels thrown
// exceptions through here, so clients never see a generic
// "Internal Server Error":
//   • Supabase connectivity / configuration problems → 503
//     (retryable) with an actionable hint.
//   • Anything else → 500 carrying the REAL error message, which is
//     also logged server-side for diagnosis.
//
// Supabase/PostgREST/Storage error messages never contain credentials
// (the service-role key travels in request headers, not in errors),
// so logging/returning the message is safe.
// ─────────────────────────────────────────────────────────────

const CONNECTIVITY =
  /supabase|fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|terminated/i;

export function errorResponse(scope: string, e: unknown): NextResponse {
  const message = e instanceof Error ? e.message : String(e);
  console.error(`[api:${scope}] ${message}`);
  const connectivity = CONNECTIVITY.test(message);
  const hint = connectivity
    ? " Supabase appears unreachable or misconfigured — verify SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY and that supabase/migrations/0001_init.sql has been applied."
    : "";
  return NextResponse.json({ error: message + hint }, { status: connectivity ? 503 : 500 });
}
