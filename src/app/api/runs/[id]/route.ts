import { NextResponse } from "next/server";
import { getRun } from "@/lib/store";
import { jsonError } from "@/lib/validation";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";
import { isRunLoopActive, startRun } from "@/lib/engine/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const run = await getRun(params.id);
  if (!run) return jsonError("Run not found", 404);

  // Serverless re-attach point: if this run claims to be active but no
  // instance holds its engine lease (frozen/killed invocation, redeploy),
  // startRun() re-queues stale nodes and continues the workflow. Lease-
  // guarded, so concurrent pollers can't double-run a stage.
  if (["queued", "running"].includes(run.status) && !isRunLoopActive(run.id)) {
    await startRun(run.id);
  }
  return NextResponse.json({ run: (await getRun(params.id)) ?? run });
  } catch (e) {
    return errorResponse("runs/[id]#GET", e);
  }
}
