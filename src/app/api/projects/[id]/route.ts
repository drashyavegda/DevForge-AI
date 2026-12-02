import { NextResponse } from "next/server";
import { getProject, deleteProject, listRunsForProject, getRun } from "@/lib/store";
import { jsonError } from "@/lib/validation";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const project = await getProject(params.id);
  if (!project) return jsonError("Project not found", 404);
  const runs = (await listRunsForProject(project.id)).map((r) => ({
    id: r.id,
    status: r.status,
    mode: r.mode,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    durationMs: r.durationMs,
    debugCycles: r.debugCycles,
    usage: r.usage,
  }));
  const latest = project.latestRunId ? await getRun(project.latestRunId) : null;
  return NextResponse.json({ project, runs, latestRun: latest ? stripArtifacts(latest) : null });
  } catch (e) {
    return errorResponse("projects/[id]#GET", e);
  }
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const ok = await deleteProject(params.id);
  if (!ok) return jsonError("Project not found", 404);
  return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse("projects/[id]#DELETE", e);
  }
}

function stripArtifacts(run: NonNullable<Awaited<ReturnType<typeof getRun>>>) {
  const { artifacts, ...rest } = run;
  return { ...rest, artifactIds: Object.keys(artifacts) };
}
