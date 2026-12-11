import { NextResponse } from "next/server";
import { getLlmConfig, llmModeLabel } from "@/lib/llm";
import { githubAvailable } from "@/lib/github";
import { supabaseConfigured, SUPABASE_BUCKET } from "@/lib/supabase";
import { listProjects } from "@/lib/store";
import { workerDispatchConfigured } from "@/lib/github-actions";

export const dynamic = "force-dynamic";

export async function GET() {
  const cfg = getLlmConfig();
  const dbConfigured = supabaseConfigured();
  let databaseError: string | null = null;
  if (dbConfigured) {
    try { await listProjects(); }
    catch (error) { databaseError = error instanceof Error ? error.message : String(error); }
  }
  const dbReady = dbConfigured && !databaseError;
  const workerReady = workerDispatchConfigured();
  const permissionHint = databaseError?.toLowerCase().includes("permission denied")
    ? " Apply supabase/migrations/0002_service_role_grants.sql and verify SUPABASE_SERVICE_ROLE_KEY is the service_role key."
    : "";
  return NextResponse.json(
    {
      status: dbReady ? "ok" : "degraded",
      service: "DevForge AI",
      time: new Date().toISOString(),
      engine: {
        mode: cfg ? "live-llm" : "deterministic",
        label: llmModeLabel(),
        provider: cfg?.provider ?? null,
        model: cfg?.model ?? null,
      },
      integrations: {
        database: dbReady ? "supabase (reachable; table access verified)" : databaseError
          ? `ERROR — ${databaseError}${permissionHint} Verify credentials and migrations 0001 + 0002.`
          : "MISSING — set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY and apply migrations 0001 + 0002",
        storage: dbReady ? `supabase storage bucket "${SUPABASE_BUCKET}" (private; not separately probed)` : "unavailable (see database)",
        worker: workerReady ? "configured" : "MISSING — set GITHUB_ACTIONS_TOKEN in Vercel with Actions: Read and write",
        github: githubAvailable() ? "available" : "not configured (ZIP download works)",
        sandbox: "isolated child processes in the OS temp dir (timeouts, process-group kills); ephemeral scratch only — durable files live in Supabase",
      },
      limits: {
        maxDebugCycles: Number(process.env.DEVFORGE_MAX_DEBUG_CYCLES || 3),
        nodeTimeoutMs: Number(process.env.DEVFORGE_NODE_TIMEOUT_MS || 240000),
      },
    },
    { status: dbReady ? 200 : 503 }
  );
}
