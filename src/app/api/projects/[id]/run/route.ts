import { NextResponse } from "next/server";
import { getProject } from "@/lib/store";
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

  const active = await getActiveRunForProject(project.id);
  if (active) return jsonError(`Project already has an active run (${active.id}: ${active.status}).`, 409);

  const created = await createRunForProject(project);
  // Queue the run, then ask GitHub Actions to process it outside Vercel.
  await dispatchDevForgeWorker();
  return NextResponse.json({ run: created }, { status: 201 });
  } catch (e) {
    return errorResponse("projects/[id]/run#POST", e);
  }
}
