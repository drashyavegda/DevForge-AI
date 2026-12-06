// ─────────────────────────────────────────────────────────────
// DevForge AI — persistence layer (Supabase Postgres)
//
// ALL platform state lives in Supabase: projects, runs, node/status
// state, agent artifacts, the append-only execution event log, file
// metadata and engine leases. Generated file BYTES and ZIP artifacts
// live in Supabase Storage (see generated-files.ts).
//
// This module is the only place that talks PostgREST for runs/projects
// — everything else goes through it. SERVER-SIDE ONLY (service-role
// key; RLS denies anon/authenticated — see supabase/migrations).
//
// Concurrency notes (serverless, multiple instances):
//   • nodes / agent_status / agent_last_action writes use atomic JSONB
//     merge RPCs so parallel workflow waves never clobber each other.
//   • usage & debug-cycle counters use atomic increment RPCs.
//   • terminal transitions use a conditional UPDATE (status NOT IN
//     terminal) so finalize() is idempotent across instances.
//   • exactly one engine loop runs per run, guarded by a lease row.
// ─────────────────────────────────────────────────────────────
import crypto from "crypto";
import { getSupabase, orThrow } from "./supabase";
import type { AgentArtifact, Project, RunEvent, RunState, RunSummary } from "./types";

export function newId(prefix = ""): string {
  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  return prefix ? `${prefix}_${id}` : id;
}

/** Pure relative-path validation for Storage keys / file API params. */
const SAFE_REL = /^[\w.\-\/ ]+$/;
export function safeRelPath(relPath: string): string | null {
  if (/^([/\\]|[A-Za-z]:)/.test(relPath)) return null; // absolute / drive letter
  const clean = relPath.replace(/^\.\/+/, "");
  if (!SAFE_REL.test(clean) || clean.split("/").some((seg) => seg === ".." || seg === "")) return null;
  return clean;
}

const TERMINAL_STATUSES = ["completed", "failed", "cancelled"] as const;

// ── Row mappers ──────────────────────────────────────────────

type ProjectRow = Record<string, unknown>;
type RunRow = Record<string, unknown>;

function rowToProject(r: ProjectRow): Project {
  return {
    id: r.id as string,
    name: r.name as string,
    idea: r.idea as string,
    description: (r.description as string) ?? "",
    audience: (r.audience as string) ?? "",
    stack: (r.stack as string) ?? "",
    projectType: (r.project_type as string) ?? "web-app",
    requirements: (r.requirements as string) ?? "",
    status: r.status as Project["status"],
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    latestRunId: (r.latest_run_id as string | null) ?? undefined,
    sample: (r.sample as boolean) ?? false,
    requireApproval: (r.require_approval as boolean) ?? false,
  };
}

function projectToRow(p: Partial<Project>): ProjectRow {
  const row: ProjectRow = {};
  if (p.id !== undefined) row.id = p.id;
  if (p.name !== undefined) row.name = p.name;
  if (p.idea !== undefined) row.idea = p.idea;
  if (p.description !== undefined) row.description = p.description;
  if (p.audience !== undefined) row.audience = p.audience;
  if (p.stack !== undefined) row.stack = p.stack;
  if (p.projectType !== undefined) row.project_type = p.projectType;
  if (p.requirements !== undefined) row.requirements = p.requirements;
  if (p.status !== undefined) row.status = p.status;
  if (p.requireApproval !== undefined) row.require_approval = p.requireApproval;
  if (p.sample !== undefined) row.sample = p.sample;
  if (p.latestRunId !== undefined) row.latest_run_id = p.latestRunId ?? null;
  if (p.createdAt !== undefined) row.created_at = p.createdAt;
  if (p.updatedAt !== undefined) row.updated_at = p.updatedAt;
  return row;
}

function rowToRun(r: RunRow, artifacts: Record<string, AgentArtifact> = {}): RunState {
  const usage = (r.usage as Record<string, number> | null) ?? {};
  return {
    id: r.id as string,
    projectId: r.project_id as string,
    status: r.status as RunState["status"],
    mode: r.mode as RunState["mode"],
    llmProvider: (r.llm_provider as string | null) ?? undefined,
    llmModel: (r.llm_model as string | null) ?? undefined,
    startedAt: String(r.started_at),
    finishedAt: r.finished_at ? String(r.finished_at) : undefined,
    durationMs: (r.duration_ms as number | null) ?? undefined,
    nodes: (r.nodes as RunState["nodes"]) ?? {},
    currentNodes: (r.current_nodes as string[]) ?? [],
    debugCycles: (r.debug_cycles as number) ?? 0,
    maxDebugCycles: (r.max_debug_cycles as number) ?? 3,
    approval: (r.approval as RunState["approval"]) ?? undefined,
    approvalResolvedFor: (r.approval_resolved_for as string[] | null) ?? undefined,
    architectureFeedback: (r.architecture_feedback as string | null) ?? undefined,
    pauseRequested: (r.pause_requested as boolean) ?? false,
    cancelRequested: (r.cancel_requested as boolean) ?? false,
    agentStatus: (r.agent_status as RunState["agentStatus"]) ?? ({} as RunState["agentStatus"]),
    agentLastAction: (r.agent_last_action as RunState["agentLastAction"]) ?? ({} as RunState["agentLastAction"]),
    usage: {
      llmCalls: usage.llmCalls ?? 0,
      llmErrors: usage.llmErrors ?? 0,
      promptTokens: usage.promptTokens ?? undefined,
      completionTokens: usage.completionTokens ?? undefined,
    },
    artifacts,
  };
}

function runToRow(run: RunState): RunRow {
  return {
    id: run.id,
    project_id: run.projectId,
    status: run.status,
    mode: run.mode,
    llm_provider: run.llmProvider ?? null,
    llm_model: run.llmModel ?? null,
    started_at: run.startedAt,
    finished_at: run.finishedAt ?? null,
    duration_ms: run.durationMs ?? null,
    nodes: run.nodes,
    current_nodes: run.currentNodes,
    debug_cycles: run.debugCycles,
    max_debug_cycles: run.maxDebugCycles,
    usage: {
      llmCalls: run.usage.llmCalls,
      llmErrors: run.usage.llmErrors,
      ...(run.usage.promptTokens !== undefined ? { promptTokens: run.usage.promptTokens } : {}),
      ...(run.usage.completionTokens !== undefined ? { completionTokens: run.usage.completionTokens } : {}),
    },
    approval: run.approval ?? null,
    approval_resolved_for: run.approvalResolvedFor ?? null,
    architecture_feedback: run.architectureFeedback ?? null,
    pause_requested: run.pauseRequested ?? false,
    cancel_requested: run.cancelRequested ?? false,
    agent_status: run.agentStatus,
    agent_last_action: run.agentLastAction,
  };
}

const RUN_SUMMARY_COLUMNS =
  "id,project_id,status,mode,started_at,finished_at,duration_ms,debug_cycles,usage";

function rowToRunSummary(r: RunRow): RunSummary {
  const usage = (r.usage as Record<string, number> | null) ?? {};
  return {
    id: r.id as string,
    projectId: r.project_id as string,
    status: r.status as RunState["status"],
    mode: r.mode as RunState["mode"],
    startedAt: String(r.started_at),
    finishedAt: r.finished_at ? String(r.finished_at) : undefined,
    durationMs: (r.duration_ms as number | null) ?? undefined,
    debugCycles: (r.debug_cycles as number) ?? 0,
    usage: { llmCalls: usage.llmCalls ?? 0, llmErrors: usage.llmErrors ?? 0 },
  };
}

// ── Projects ─────────────────────────────────────────────────

export async function listProjects(): Promise<Project[]> {
  const sb = getSupabase();
  const { data, error } = await sb.from("projects").select("*").order("updated_at", { ascending: false });
  if (error) throw new Error(`Supabase listProjects: ${error.message}`);
  return (data ?? []).map((r) => rowToProject(r as ProjectRow));
}

export async function getProject(id: string): Promise<Project | null> {
  const sb = getSupabase();
  const { data, error } = await sb.from("projects").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(`Supabase getProject: ${error.message}`);
  return data ? rowToProject(data as ProjectRow) : null;
}

export async function createProject(
  input: Omit<Project, "id" | "createdAt" | "updatedAt" | "status">
): Promise<Project> {
  const sb = getSupabase();
  const now = new Date().toISOString();
  const row = projectToRow({
    ...input,
    id: newId("prj"),
    status: "draft",
    createdAt: now,
    updatedAt: now,
  });
  const { data, error } = await sb.from("projects").insert(row).select("*").single();
  if (error) throw new Error(`Supabase createProject: ${error.message}`);
  return rowToProject(data as ProjectRow);
}

export async function updateProject(id: string, patch: Partial<Project>): Promise<Project | null> {
  const sb = getSupabase();
  const row = projectToRow({ ...patch, id });
  row.updated_at = new Date().toISOString();
  const { data, error } = await sb.from("projects").update(row).eq("id", id).select("*").maybeSingle();
  if (error) throw new Error(`Supabase updateProject: ${error.message}`);
  return data ? rowToProject(data as ProjectRow) : null;
}

/** Delete a project and ALL related state (runs, events, artifacts, files, Storage objects). */
export async function deleteProject(id: string): Promise<boolean> {
  const sb = getSupabase();
  const existing = await getProject(id);
  if (!existing) return false;

  // Runs of this project → events, artifacts, runs.
  const { data: runRows, error: runErr } = await sb.from("runs").select("id").eq("project_id", id);
  if (runErr) throw new Error(`Supabase deleteProject(runs): ${runErr.message}`);
  const runIds = (runRows ?? []).map((r) => r.id as string);
  for (const chunk of chunks(runIds, 100)) {
    if (chunk.length === 0) continue;
    const { error } = await sb.from("run_events").delete().in("run_id", chunk);
    if (error) throw new Error(`Supabase deleteProject(events): ${error.message}`);
    const { error: aErr } = await sb.from("run_artifacts").delete().in("run_id", chunk);
    if (aErr) throw new Error(`Supabase deleteProject(artifacts): ${aErr.message}`);
  }
  if (runIds.length > 0) {
    const { error } = await sb.from("runs").delete().eq("project_id", id);
    if (error) throw new Error(`Supabase deleteProject(runs delete): ${error.message}`);
  }

  // File + artifact metadata (and the Storage objects they point at).
  const { data: fileRows, error: fErr } = await sb.from("project_files").select("path").eq("project_id", id);
  if (fErr) throw new Error(`Supabase deleteProject(files): ${fErr.message}`);
  const { data: artRows, error: aErr } = await sb.from("project_artifacts").select("storage_path").eq("project_id", id);
  if (aErr) throw new Error(`Supabase deleteProject(artifact meta): ${aErr.message}`);

  const { error: pfErr } = await sb.from("project_files").delete().eq("project_id", id);
  if (pfErr) throw new Error(`Supabase deleteProject(project_files): ${pfErr.message}`);
  const { error: paErr } = await sb.from("project_artifacts").delete().eq("project_id", id);
  if (paErr) throw new Error(`Supabase deleteProject(project_artifacts): ${paErr.message}`);

  const { data: delRows, error: pErr } = await sb.from("projects").delete().eq("id", id).select("id");
  if (pErr) throw new Error(`Supabase deleteProject(project): ${pErr.message}`);

  // Storage cleanup by exact path (never by prefix scan).
  const { deleteStorageObjects } = await import("./generated-files");
  const paths = [
    ...(fileRows ?? []).map((f) => generatedStoragePath(id, f.path as string)),
    ...(artRows ?? []).map((a) => a.storage_path as string),
  ];
  if (paths.length > 0) {
    try {
      await deleteStorageObjects(paths);
    } catch {
      // Metadata is already gone; leftover objects are inert and unreferenced.
    }
  }
  return (delRows?.length ?? 0) > 0;
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// ── Runs ─────────────────────────────────────────────────────

export async function createRun(run: RunState): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.from("runs").insert(runToRow(run));
  if (error) throw new Error(`Supabase createRun: ${error.message}`);
}

export async function getRun(id: string): Promise<RunState | null> {
  const sb = getSupabase();
  const { data, error } = await sb.from("runs").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(`Supabase getRun: ${error.message}`);
  if (!data) return null;
  const artifacts = await getArtifacts(id);
  return rowToRun(data as RunRow, artifacts);
}

/** Lightweight status probe (SSE finishers, health checks). */
export async function getRunStatus(id: string): Promise<RunState["status"] | null> {
  const sb = getSupabase();
  const { data, error } = await sb.from("runs").select("status").eq("id", id).maybeSingle();
  if (error) throw new Error(`Supabase getRunStatus: ${error.message}`);
  return data ? (data.status as RunState["status"]) : null;
}

/** Lightweight control-flag probe for in-flight cancel polling. */
export async function getRunFlags(
  id: string
): Promise<{ status: RunState["status"]; cancelRequested: boolean } | null> {
  const sb = getSupabase();
  const { data, error } = await sb.from("runs").select("status,cancel_requested").eq("id", id).maybeSingle();
  if (error) throw new Error(`Supabase getRunFlags: ${error.message}`);
  if (!data) return null;
  return { status: data.status as RunState["status"], cancelRequested: (data.cancel_requested as boolean) ?? false };
}

/** Batch summary fetch (dashboard lists N projects' latest runs in one query). */
export async function getRunsByIds(ids: string[]): Promise<RunSummary[]> {
  if (ids.length === 0) return [];
  const sb = getSupabase();
  const { data, error } = await sb.from("runs").select(RUN_SUMMARY_COLUMNS).in("id", ids);
  if (error) throw new Error(`Supabase getRunsByIds: ${error.message}`);
  return (data ?? []).map((r) => rowToRunSummary(r as RunRow));
}

export async function listRunsForProject(projectId: string): Promise<RunSummary[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("runs")
    .select(RUN_SUMMARY_COLUMNS)
    .eq("project_id", projectId)
    .order("started_at", { ascending: false });
  if (error) throw new Error(`Supabase listRunsForProject: ${error.message}`);
  return (data ?? []).map((r) => rowToRunSummary(r as RunRow));
}

/** Queue scan for the persistent worker. Queued work is always prioritized;
 * only expired/unleased running rows are considered for crash recovery. This
 * prevents the oldest healthy runs from occupying every poll batch forever. */
export async function listRunnableRunIds(limit = 3): Promise<string[]> {
  const sb = getSupabase();
  const safeLimit = Math.max(1, Math.min(limit, 20));
  const { data: queued, error: queuedError } = await sb.from("runs").select("id")
    .eq("status", "queued")
    .order("started_at", { ascending: true })
    .limit(safeLimit);
  if (queuedError) throw new Error(`Supabase listRunnableRunIds(queued): ${queuedError.message}`);

  const ids = (queued ?? []).map((row) => String(row.id));
  // Never let stale "running" rows block freshly queued work. Checking
  // leases is an RPC per row and can be slow; queued work must start first.
  if (ids.length > 0) return ids;

  const { data: running, error: runningError } = await sb.from("runs").select("id")
    .eq("status", "running")
    .order("started_at", { ascending: true })
    .limit(safeLimit * 4);
  if (runningError) throw new Error(`Supabase listRunnableRunIds(running): ${runningError.message}`);

  for (const row of running ?? []) {
    if (ids.length >= safeLimit) break;
    const id = String(row.id);
    if (await leaseActive(id)) continue;
    ids.push(id);
  }
  return ids;
}

/**
 * Update scalar run fields (and optionally FULL replacements of nodes /
 * agentStatus / agentLastAction). Parallel wave-completion writes must
 * use mergeRunJson()/putArtifact() instead — they are atomic server-side.
 */
export async function updateRun(id: string, patch: Partial<RunState>): Promise<void> {
  if (patch.artifacts !== undefined) {
    throw new Error("updateRun: artifacts must be written with putArtifact()/deleteArtifacts()");
  }
  const sb = getSupabase();
  const row: RunRow = { updated_at: new Date().toISOString() };
  const p = patch as Partial<RunState> & Record<string, unknown>;
  const set = (col: string, val: unknown) => {
    row[col] = val === undefined ? null : val;
  };
  if ("status" in p) set("status", p.status);
  if ("mode" in p) set("mode", p.mode);
  if ("llmProvider" in p) set("llm_provider", p.llmProvider);
  if ("llmModel" in p) set("llm_model", p.llmModel);
  if ("startedAt" in p) set("started_at", p.startedAt);
  if ("finishedAt" in p) set("finished_at", p.finishedAt);
  if ("durationMs" in p) set("duration_ms", p.durationMs);
  if ("nodes" in p) set("nodes", p.nodes);
  if ("currentNodes" in p) set("current_nodes", p.currentNodes);
  if ("debugCycles" in p) set("debug_cycles", p.debugCycles);
  if ("maxDebugCycles" in p) set("max_debug_cycles", p.maxDebugCycles);
  if ("approval" in p) set("approval", p.approval ?? null);
  if ("approvalResolvedFor" in p) set("approval_resolved_for", p.approvalResolvedFor ?? null);
  if ("architectureFeedback" in p) set("architecture_feedback", p.architectureFeedback);
  if ("pauseRequested" in p) set("pause_requested", p.pauseRequested);
  if ("cancelRequested" in p) set("cancel_requested", p.cancelRequested);
  if ("agentStatus" in p) set("agent_status", p.agentStatus);
  if ("agentLastAction" in p) set("agent_last_action", p.agentLastAction);
  if (Object.keys(row).length === 1) return; // nothing to update
  const { error } = await sb.from("runs").update(row).eq("id", id);
  if (error) throw new Error(`Supabase updateRun: ${error.message}`);
}

/** Atomic JSONB merge into nodes / agent_status / agent_last_action (RPC). */
export async function mergeRunJson(
  id: string,
  field: "nodes" | "agent_status" | "agent_last_action",
  patch: Record<string, unknown>
): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.rpc("devforge_merge_run_json", {
    p_run_id: id,
    p_field: field,
    p_patch: patch,
  });
  if (error) throw new Error(`Supabase mergeRunJson(${field}): ${error.message}`);
}

/** Atomic usage counter increment (RPC). */
export async function bumpUsage(
  id: string,
  delta: { llmCalls?: number; llmErrors?: number; promptTokens?: number; completionTokens?: number }
): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.rpc("devforge_bump_usage", {
    p_run_id: id,
    p_llm_calls: delta.llmCalls ?? 0,
    p_llm_errors: delta.llmErrors ?? 0,
    p_prompt_tokens: delta.promptTokens ?? 0,
    p_completion_tokens: delta.completionTokens ?? 0,
  });
  if (error) throw new Error(`Supabase bumpUsage: ${error.message}`);
}

/** Atomic debug-cycle counter increment (RPC). */
export async function bumpDebugCycles(id: string, by = 1): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.rpc("devforge_bump_debug_cycles", { p_run_id: id, p_by: by });
  if (error) throw new Error(`Supabase bumpDebugCycles: ${error.message}`);
}

/**
 * Idempotent terminal transition: applies the update ONLY if the run is
 * not already completed/failed/cancelled. Returns true for the winner.
 */
export async function finalizeRun(
  id: string,
  patch: Partial<RunState>
): Promise<boolean> {
  const sb = getSupabase();
  const row: RunRow = { updated_at: new Date().toISOString() };
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.finishedAt !== undefined) row.finished_at = patch.finishedAt;
  if (patch.durationMs !== undefined) row.duration_ms = patch.durationMs;
  if (patch.currentNodes !== undefined) row.current_nodes = patch.currentNodes;
  if (patch.approval !== undefined) row.approval = patch.approval ?? null;
  const { data, error } = await sb
    .from("runs")
    .update(row)
    .eq("id", id)
    .not("status", "in", `(${TERMINAL_STATUSES.join(",")})`)
    .select("id");
  if (error) throw new Error(`Supabase finalizeRun: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

// ── Artifacts ────────────────────────────────────────────────

export async function getArtifacts(runId: string): Promise<Record<string, AgentArtifact>> {
  const sb = getSupabase();
  const { data, error } = await sb.from("run_artifacts").select("*").eq("run_id", runId);
  if (error) throw new Error(`Supabase getArtifacts: ${error.message}`);
  const out: Record<string, AgentArtifact> = {};
  for (const r of data ?? []) {
    const row = r as Record<string, unknown>;
    out[row.key as string] = {
      agent: row.agent as AgentArtifact["agent"],
      nodeId: row.node_id as string,
      mode: row.mode as AgentArtifact["mode"],
      finishedAt: row.finished_at ? String(row.finished_at) : "",
      durationMs: (row.duration_ms as number) ?? 0,
      summary: (row.summary as string) ?? "",
      payload: row.payload,
    };
  }
  return out;
}

export async function putArtifact(runId: string, artifact: AgentArtifact): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.from("run_artifacts").upsert(
    {
      run_id: runId,
      key: artifact.nodeId,
      agent: artifact.agent,
      node_id: artifact.nodeId,
      mode: artifact.mode,
      summary: artifact.summary,
      payload: artifact.payload ?? null,
      finished_at: artifact.finishedAt,
      duration_ms: artifact.durationMs,
    },
    { onConflict: "run_id,key" }
  );
  if (error) throw new Error(`Supabase putArtifact: ${error.message}`);
}

export async function deleteArtifacts(runId: string, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const sb = getSupabase();
  const { error } = await sb.from("run_artifacts").delete().eq("run_id", runId).in("key", keys);
  if (error) throw new Error(`Supabase deleteArtifacts: ${error.message}`);
}

// ── Events (append-only; identity `seq` is the cursor) ───────

export async function appendEvent(
  runId: string,
  event: Omit<RunEvent, "id" | "runId" | "at"> & Partial<Pick<RunEvent, "at">>
): Promise<RunEvent> {
  const sb = getSupabase();
  const full: RunEvent = {
    ...event,
    id: newId("ev"),
    runId,
    at: event.at ?? new Date().toISOString(),
  };
  const { data, error } = await sb
    .from("run_events")
    .insert({
      run_id: runId,
      event_id: full.id,
      type: full.type,
      agent: full.agent ?? null,
      node_id: full.nodeId ?? null,
      title: full.title,
      detail: full.detail ?? null,
      data: full.data ?? null,
      at: full.at,
    })
    .select("seq,event_id,type,agent,node_id,title,detail,data,at,run_id")
    .single();
  if (error) throw new Error(`Supabase appendEvent: ${error.message}`);
  const r = data as Record<string, unknown>;
  return {
    id: r.event_id as string,
    runId,
    at: String(r.at),
    type: r.type as RunEvent["type"],
    agent: (r.agent as RunEvent["agent"]) ?? undefined,
    nodeId: (r.node_id as string) ?? undefined,
    title: r.title as string,
    detail: (r.detail as string) ?? undefined,
    data: (r.data as Record<string, unknown>) ?? undefined,
  };
}

/** Fetch events after a seq cursor, paginating past PostgREST row limits. */
export async function getEvents(
  runId: string,
  afterSeq = 0,
  maxEvents = 20000
): Promise<{ events: RunEvent[]; index: number }> {
  const sb = getSupabase();
  const events: RunEvent[] = [];
  let cursor = afterSeq;
  for (let page = 0; page < 20 && events.length < maxEvents; page++) {
    const { data, error } = await sb
      .from("run_events")
      .select("*")
      .eq("run_id", runId)
      .gt("seq", cursor)
      .order("seq", { ascending: true })
      .limit(1000);
    if (error) throw new Error(`Supabase getEvents: ${error.message}`);
    const rows = (data ?? []) as Record<string, unknown>[];
    if (rows.length === 0) break;
    for (const r of rows) {
      events.push({
        id: r.event_id as string,
        runId,
        at: String(r.at),
        type: r.type as RunEvent["type"],
        agent: (r.agent as RunEvent["agent"]) ?? undefined,
        nodeId: (r.node_id as string) ?? undefined,
        title: r.title as string,
        detail: (r.detail as string) ?? undefined,
        data: (r.data as Record<string, unknown>) ?? undefined,
      });
      cursor = Number(r.seq);
    }
    if (rows.length < 1000) break;
  }
  return { events, index: cursor };
}

// ── Engine leases (single-writer guarantee across instances) ────

export async function tryAcquireLease(runId: string, owner: string, ttlSec = 15): Promise<boolean> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("devforge_try_acquire_lease", {
    p_run_id: runId,
    p_owner: owner,
    p_ttl_sec: ttlSec,
  });
  if (error) throw new Error(`Supabase tryAcquireLease: ${error.message}`);
  return data === true;
}

export async function renewLease(runId: string, owner: string, ttlSec = 15): Promise<boolean> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("devforge_renew_lease", {
    p_run_id: runId,
    p_owner: owner,
    p_ttl_sec: ttlSec,
  });
  if (error) throw new Error(`Supabase renewLease: ${error.message}`);
  return data === true;
}

export async function releaseLease(runId: string, owner: string): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.rpc("devforge_release_lease", { p_run_id: runId, p_owner: owner });
  if (error) throw new Error(`Supabase releaseLease: ${error.message}`);
}

export async function leaseActive(runId: string): Promise<boolean> {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("devforge_lease_active", { p_run_id: runId });
  if (error) throw new Error(`Supabase leaseActive: ${error.message}`);
  return data === true;
}

// ── Storage path helpers (shared with generated-files.ts) ─────

export function generatedStoragePath(projectId: string, relPath: string): string {
  return `projects/${projectId}/files/${relPath}`;
}
export function artifactStoragePath(projectId: string, name: string): string {
  return `projects/${projectId}/artifacts/${name}`;
}

export { orThrow };
