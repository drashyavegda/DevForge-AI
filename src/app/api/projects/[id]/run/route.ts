import { NextResponse } from "next/server";
import { getProject, getRun } from "@/lib/store";
import { jsonError } from "@/lib/validation";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";
import { rateLimit, clientKey } from "@/lib/ratelimit";
import { createRunForProject, getActiveRunForProject } from "@/lib/engine/engine";
import { dispatchDevForgeWorker } from "@/lib/github-actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: { id: string } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const rl = rateLimit(clientKey(req));
  if (!rl.ok) return jsonError(`Rate limit exceeded. Retry in ${rl.retryAfterSec}s.`, 429);

  const project = await getProject(params.id);
  if (!project) return jsonError("Project not found", 404);

  let retryWorker = false;
  try {
    const body = await req.json();
    retryWorker = !!(body && typeof body === "object" && (body as { retryWorker?: unknown }).retryWorker === true);
  } catch { /* empty body starts a new run */ }

  const active = await getActiveRunForProject(project.id);
  if (active && (!retryWorker || !["queued", "running"].includes(active.status))) {
    return jsonError(`Project already has an active run (${active.id}: ${active.status}).`, 409);
  }
  const run = active ? await getRun(active.id) : await createRunForProject(project);
  if (!run) return jsonError("Queued run not found. Refresh the project and try again.", 404);
  let workerDispatch: { ok: boolean; error?: string } = { ok: false };
  try {
    await dispatchDevForgeWorker();
    workerDispatch = { ok: true };
  } catch (error) {
    workerDispatch.error = error instanceof Error ? error.message : String(error);
    console.error(`[api:projects/[id]/run] Worker dispatch deferred: ${workerDispatch.error}`);
  }
  return NextResponse.json({ run, workerDispatch }, { status: 202 });
  } catch (e) {
    return errorResponse("projects/[id]/run#POST", e);
  }
}
