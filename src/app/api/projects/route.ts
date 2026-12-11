import { NextResponse } from "next/server";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";
import { listProjects, createProject, getProject, getRunsByIds } from "@/lib/store";
import { CreateProjectSchema, jsonError, formatZodError } from "@/lib/validation";
import { rateLimit, clientKey } from "@/lib/ratelimit";
import { createRunForProject } from "@/lib/engine/engine";
import { AGENT_REGISTRY } from "@/lib/types";
import { dispatchDevForgeWorker } from "@/lib/github-actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const projects = await listProjects();
  // One batched query for all latest runs (never N+1).
  const latestIds = projects.map((p) => p.latestRunId).filter((x): x is string => !!x);
  const runSummaries = await getRunsByIds([...new Set(latestIds)]);
  const byId = new Map(runSummaries.map((r) => [r.id, r]));

  const payload = projects.map((p) => {
    const run = p.latestRunId ? byId.get(p.latestRunId) ?? null : null;
    return {
      ...p,
      latestRun: run
        ? { id: run.id, status: run.status, mode: run.mode, startedAt: run.startedAt, finishedAt: run.finishedAt, durationMs: run.durationMs, debugCycles: run.debugCycles }
        : null,
    };
  });
  return NextResponse.json({ projects: payload, agents: AGENT_REGISTRY });
  } catch (e) {
    return errorResponse("projects#GET", e);
  }
}

export async function POST(req: Request) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const rl = rateLimit(clientKey(req));
  if (!rl.ok) return jsonError(`Rate limit exceeded. Retry in ${rl.retryAfterSec}s.`, 429);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid JSON body");
  }
  const parsed = CreateProjectSchema.safeParse(body);
  if (!parsed.success) return jsonError(formatZodError(parsed.error), 422);

  const input = parsed.data;
  const idea = `${input.idea}${input.requirements ? `\n\nAdditional requirements:\n${input.requirements}` : ""}`;
  const derivedName =
    input.idea.trim().split(/\s+/).slice(0, 3).join(" ").replace(/[^A-Za-z0-9 ]/g, "").slice(0, 40) || "Untitled Project";
  const project = await createProject({
    name: input.name?.trim() || derivedName,
    idea,
    description: input.description?.trim() || input.idea.slice(0, 160),
    audience: input.audience?.trim() || "",
    stack: input.stack?.trim() || "",
    projectType: input.projectType?.trim() || "web-app",
    requirements: input.requirements?.trim() || "",
    requireApproval: input.requireApproval ?? false,
    sample: false,
  });

  let run = null;
  let workerDispatch: { ok: boolean; error?: string } | null = null;
  if (input.autoStart) {
    run = await createRunForProject(project);
    try {
      await dispatchDevForgeWorker();
      workerDispatch = { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[api:projects#POST] Worker dispatch deferred: ${message}`);
      workerDispatch = { ok: false, error: message };
    }
  }
  const currentProject = run ? (await getProject(project.id)) ?? project : project;
  return NextResponse.json({ project: currentProject, run, workerDispatch }, { status: 201 });
  } catch (e) {
    return errorResponse("projects#POST", e);
  }
}
