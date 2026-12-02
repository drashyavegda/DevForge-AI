import { NextResponse } from "next/server";
import { getLlmConfig, llmModeLabel } from "@/lib/llm";
import { githubAvailable } from "@/lib/github";
import { supabaseConfigured } from "@/lib/supabase";
import { SUPABASE_BUCKET } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  const cfg = getLlmConfig();
  const dbConfigured = supabaseConfigured();
  return NextResponse.json(
    {
      status: dbConfigured ? "ok" : "degraded",
      service: "DevForge AI",
      time: new Date().toISOString(),
      engine: {
        mode: cfg ? "live-llm" : "deterministic",
        label: llmModeLabel(),
        provider: cfg?.provider ?? null,
        model: cfg?.model ?? null,
      },
      integrations: {
        database: dbConfigured ? "supabase (configured)" : "MISSING — set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY and apply supabase/migrations/0001_init.sql",
        storage: dbConfigured ? `supabase storage bucket "${SUPABASE_BUCKET}" (private)` : "unavailable (see database)",
        github: githubAvailable() ? "available" : "not configured (ZIP download works)",
        sandbox: "isolated child processes in the OS temp dir (timeouts, process-group kills); ephemeral scratch only — durable files live in Supabase",
      },
      limits: {
        maxDebugCycles: Number(process.env.DEVFORGE_MAX_DEBUG_CYCLES || 3),
        nodeTimeoutMs: Number(process.env.DEVFORGE_NODE_TIMEOUT_MS || 240000),
      },
    },
    { status: dbConfigured ? 200 : 503 }
  );
}
