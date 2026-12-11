// ─────────────────────────────────────────────────────────────
// DevForge AI — orchestration engine (Supabase-persisted, worker-driven)
//
// A graph-based workflow engine with:
//   • real state transitions persisted to Supabase (resumable)
//   • dependency resolution + conditional edges (QA repair loop)
//   • per-node timeouts, retry limits, abort propagation
//   • pause / resume / cancel / human-approval control surface
//   • append-only event log (Postgres) streamed over SSE
//
// PERSISTENT WORKER DESIGN — one writer per run:
 //   • A long-lived Node worker polls the durable Supabase run queue.
 //   • Each run is protected by a database lease with a TTL heartbeat.
 //   • Worker restarts recover stale "running" nodes after lease expiry.
 //   • API routes never own long-running stage execution.
 //   • Pause/approval gates release the lease; the worker resumes after
 //     the control surface moves the run back to "running".
 //   • Parallel wave completions use atomic JSONB-merge RPCs.
 //
 // It is deliberately NOT a "nine prompts in parallel" fake: every
// node delegates to a specialized agent, consumes upstream structured
// artifacts, and its output feeds the next node.
// ─────────────────────────────────────────────────────────────
import { NODES, NODE_BY_ID, isReady, isSkippable } from "./graph";
import * as store from "../store";
import { getLlmConfig } from "../llm";
import { newId } from "../store";
import {
  readGeneratedFileMap,
  saveGeneratedFiles,
} from "../generated-files";
import { materializeFiles, projectScratchDir, removeScratchDir } from "../scratch";
import type {
  AgentArtifact,
  AgentFloorStatus,
  AgentId,
  Project,
  RunEvent,
  RunState,
  RunSummary,
  WorkflowNodeId,
} from "../types";
import { getAgentHandler } from "../agents";
import type { AgentContext, NodeResult } from "../agents/shared";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const LEASE_TTL_SEC = Number(process.env.DEVFORGE_LEASE_TTL_SEC || 15);
const LEASE_RENEW_MS = Math.max(1000, Math.floor((LEASE_TTL_SEC * 1000) / 3));

interface ActiveRun {
  owner: string;
  controllers: Map<WorkflowNodeId, AbortController>;
}
const activeRuns = new Map<string, ActiveRun>();

const AGENTS: AgentId[] = ["ceo", "pm", "research", "architect", "designer", "developer", "qa", "security", "devops"];

const initialAgentStatus = (): Record<AgentId, AgentFloorStatus> =>
  Object.fromEntries(AGENTS.map((a) => [a, "idle"])) as Record<AgentId, AgentFloorStatus>;

/** Persist + (bus-free) event log write. Engine-level emits are awaited for ordering. */
async function emitEvent(
  runId: string,
  event: Omit<RunEvent, "id" | "runId" | "at"> & Partial<Pick<RunEvent, "at">>
): Promise<void> {
  await store.appendEvent(runId, event);
}

export async function createRunForProject(project: Project): Promise<RunState> {
  const cfg = getLlmConfig();
  const run: RunState = {
    id: newId("run"),
    projectId: project.id,
    status: "queued",
    mode: cfg ? "live-llm" : "deterministic",
    llmProvider: cfg?.name,
    llmModel: cfg?.model,
    startedAt: new Date().toISOString(),
    nodes: Object.fromEntries(
      NODES.map((n) => [n.id, { nodeId: n.id, status: "pending" as const, attempts: 0 }])
    ),
    currentNodes: [],
    debugCycles: 0,
    maxDebugCycles: Number(process.env.DEVFORGE_MAX_DEBUG_CYCLES || 3),
    usage: { llmCalls: 0, llmErrors: 0 },
    artifacts: {},
    approvalResolvedFor: [],
    agentStatus: initialAgentStatus(),
    agentLastAction: Object.fromEntries(AGENTS.map((a) => [a, "Awaiting work"])) as Record<AgentId, string>,
  };
  await store.createRun(run);
  await store.updateProject(project.id, { status: "building", latestRunId: run.id });
  return run;
}

/** True when THIS process is currently running the loop for the run. */
export function isRunLoopActive(runId: string): boolean {
  return activeRuns.has(runId);
}

/** True when ANY instance holds a live lease (DB-backed). */
export async function isRunLoopActiveAnywhere(runId: string): Promise<boolean> {
  try {
    return await store.leaseActive(runId);
  } catch {
    return false;
  }
}

/**
 * Attach the engine loop to a run if (and only if) it should be running
 * and no process owns the lease yet. Called by the persistent worker;
 * API routes only enqueue runs and never execute workflow stages.
 */
export async function startRun(runId: string, waitForCompletion = false): Promise<void> {
  if (activeRuns.has(runId)) { console.log(`[engine] ${runId}: already active in this process.`); return; } // loop already active in this process
  // Cheap lease probe FIRST — repeated worker polls cost one RPC while
  // a healthy worker already owns the run.
  if (await isRunLoopActiveAnywhere(runId)) { console.log(`[engine] ${runId}: database lease is already active; skipping duplicate start.`); return; } // another instance owns it

  const run = await store.getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found in the worker Supabase database`);
  console.log(`[engine] ${runId}: loaded run with status "${run.status}".`);
  if (!["queued", "running"].includes(run.status)) { console.log(`[engine] ${runId}: status is not runnable; skipping.`); return; }

  const owner = newId("eng");
  const acquired = await store.tryAcquireLease(runId, owner, LEASE_TTL_SEC);
  if (!acquired) { console.log(`[engine] ${runId}: lease acquisition failed; another worker may own it.`); return; } // lost the race — the winner is running it

  // Crash recovery: stages left "running" by a dead instance go back to
  // pending (attempts preserved so retry limits still hold).
  let nodes = run.nodes;
  let recovered = false;
  for (const [id, n] of Object.entries(nodes)) {
    if (n.status === "running") {
      nodes = { ...nodes, [id]: { ...n, status: "pending" as const } };
      recovered = true;
    }
  }
  if (recovered) await store.updateRun(runId, { nodes });
  if (run.status !== "running") await store.updateRun(runId, { status: "running" });
  await store.updateProject(run.projectId, { status: "building", latestRunId: runId });
  console.log(`[engine] ${runId}: lease acquired; launching runLoop for project ${run.projectId}.`);

  // API callers retain the non-blocking behavior. The external Actions worker
  // opts in to waiting so its process stays alive for the full workflow.
  const loop = runLoop(runId, owner).catch(async (err) => {
    console.error(`[engine] ${runId}: runLoop crashed:`, err);
    await emitEvent(runId, { type: "error", agent: "system", title: "Engine crash", detail: String(err) }).catch(() => {});
    await finalize(runId, "failed", String(err)).catch(() => {});
  });
  if (waitForCompletion) await loop;
  else void loop;
}

async function runLoop(runId: string, owner: string): Promise<void> {
  activeRuns.set(runId, { owner, controllers: new Map() });
  console.log(`[engine] ${runId}: runLoop entered.`);

  // Lease heartbeat: if renewal ever fails, another instance took over —
  // this loop must stop to preserve the single-writer invariant.
  let leaseLost = false;
  const renewTimer = setInterval(() => {
    store
      .renewLease(runId, owner, LEASE_TTL_SEC)
      .then((ok) => {
        if (!ok) leaseLost = true;
      })
      .catch(() => {
        leaseLost = true;
      });
  }, LEASE_RENEW_MS);
  (renewTimer as unknown as { unref?: () => void }).unref?.();

  try {
    // The worker executes calls, so its configuration is authoritative.
    const workerConfig = getLlmConfig();
    if (process.env.DEVFORGE_REQUIRE_LLM === "1" && !workerConfig) {
      throw new Error("Worker has no AI provider configured; set a provider key in GitHub Actions secrets.");
    }
    await store.updateRun(runId, {
      mode: workerConfig ? "live-llm" : "deterministic",
      llmProvider: workerConfig?.name,
      llmModel: workerConfig?.model,
    });
    // "Run started" is emitted only for a genuinely fresh run — crash
    // re-attaches (attempts > 0) must not duplicate the announcement.
    const initial = await store.getRun(runId);
    const firstRun = initial ? Object.values(initial.nodes).every((n) => n.attempts === 0) : true;
    if (firstRun) {
      await emitEvent(runId, {
        type: "run_started",
        agent: "ceo",
        title: "Run started",
        detail: `Mode: ${initial?.mode === "live-llm" ? "Live LLM" : "Deterministic engine"}. ${NODES.length} workflow stages, max ${initial?.maxDebugCycles ?? 3} repair cycles.`,
      });
    }

    for (;;) {
      if (leaseLost) {
        await emitEvent(runId, {
          type: "error",
          agent: "system",
          title: "Engine lease lost",
          detail: "Another instance took over this run (lease expired or serverless instance frozen). Progress continues there.",
        }).catch(() => {});
        return;
      }

      let run = await store.getRun(runId);
      if (!run) return;

      if (run.cancelRequested || run.status === "cancelled") {
        await abortAll(runId);
        await finalize(runId, "cancelled", "Cancelled by user.");
        return;
      }
      // Gates: exit and release the lease. The control surface (approve /
      // resume) or the next client poll re-attaches the loop.
      if (run.status === "paused" || run.status === "awaiting_approval") {
        return;
      }

      // Mark dead-end nodes as skipped (closed conditional edges).
      let mutated = false;
      for (const def of NODES) {
        if (isSkippable(def, run)) {
          await store.updateRun(runId, {
            nodes: { ...run.nodes, [def.id]: { ...run.nodes[def.id], status: "skipped", finishedAt: new Date().toISOString() } },
          });
          run = (await store.getRun(runId))!;
          mutated = true;
          await emitEvent(runId, { type: "node_completed", agent: def.agent, nodeId: def.id, title: `${def.label} — skipped`, detail: "Conditional path not taken." });
        }
      }
      if (mutated) continue;

      const ready = NODES.filter((n) => isReady(n, run));
      const running = Object.values(run.nodes).filter((n) => n.status === "running");

      if (ready.length === 0 && running.length > 0) {
        await sleep(250);
        continue;
      }
      if (ready.length === 0 && running.length === 0) {
        const all = Object.values(run.nodes);
        const settled = all.every((n) => n.status === "completed" || n.status === "skipped");
        if (settled) {
          const mandatory = NODES.filter((n) => n.id !== "fix");
          const qa = run.artifacts.qa?.payload as { verdict?: string; checks?: { type: string; passed: boolean }[] } | undefined;
          const requiredChecks = ["structure", "syntax", "unit-test", "boot"];
          const qaPassed = qa?.verdict === "pass" && requiredChecks.every((type) => qa.checks?.some((c) => c.type === type && c.passed));
          if (!mandatory.every((n) => run.nodes[n.id]?.status === "completed") || !qaPassed || !run.artifacts.deliver) {
            await finalize(runId, "failed", "Required workflow stages, QA checks, or delivery are missing or failed.");
          } else {
            await finalize(runId, "completed");
          }
        } else {
          const stuck = all.filter((n) => n.status === "pending" || n.status === "failed").map((n) => n.nodeId);
          await finalize(runId, "failed", `Workflow could not reach a terminal state. Stuck/failed nodes: ${stuck.join(", ")}`);
        }
        return;
      }

      await store.updateRun(runId, { currentNodes: ready.map((r) => r.id) });
      await Promise.all(ready.map((def) => executeNode(runId, def.id)));

      const stop = await postNodeChecks(runId);
      if (stop) return;
      await sleep(100);
    }
  } finally {
    clearInterval(renewTimer);
    activeRuns.delete(runId);
    try {
      await store.releaseLease(runId, owner);
    } catch {
      /* lease expiry handles the worst case */
    }
    // Dispose of this invocation's ephemeral scratch workspace.
    try {
      const r = await store.getRun(runId);
      if (r) removeScratchDir(projectScratchDir(r.projectId, runId));
    } catch {
      /* best effort */
    }
  }
}

async function executeNode(runId: string, nodeId: WorkflowNodeId): Promise<void> {
  const def = NODE_BY_ID.get(nodeId)!;
  const active = activeRuns.get(runId);
  if (!active) return;

  let run = await store.getRun(runId);
  if (!run) return;
  const nodeState = run.nodes[nodeId];
  const attempt = nodeState.attempts + 1;

  await store.mergeRunJson(runId, "nodes", {
    [nodeId]: { ...nodeState, status: "running", attempts: attempt, startedAt: new Date().toISOString() },
  });
  await store.mergeRunJson(runId, "agent_status", { [def.agent]: "working" });
  await store.mergeRunJson(runId, "agent_last_action", { [def.agent]: def.label });
  await emitEvent(runId, { type: "node_started", agent: def.agent, nodeId, title: `${def.label} — attempt ${attempt}`, detail: def.description });

  if (nodeId === "fix") {
    await store.bumpDebugCycles(runId, 1);
    const fresh = await store.getRun(runId);
    await emitEvent(runId, { type: "debug_cycle", agent: "developer", nodeId, title: `Repair cycle ${fresh?.debugCycles ?? 1} started`, detail: "QA failures handed to the Developer agent." });
  }

  // Mark matching PM tasks in progress.
  await markTasks(runId, nodeId, "in_progress");

  const ctrl = new AbortController();
  active.controllers.set(nodeId, ctrl);
  const cancelPoll = setInterval(() => {
    store
      .getRunFlags(runId)
      .then((flags) => {
        if (flags?.cancelRequested) ctrl.abort();
      })
      .catch(() => {});
  }, 400);
  (cancelPoll as unknown as { unref?: () => void }).unref?.();

  const startedAt = Date.now();
  try {
    const ctx = await buildContext(runId, ctrl.signal);
    const handler = getAgentHandler(nodeId);
    const result = await withTimeout(def.timeoutMs, () => handler(ctx), () => ctrl.abort(), `Node ${nodeId} exceeded ${def.timeoutMs}ms`);
    const durationMs = Date.now() - startedAt;

    const artifact: AgentArtifact = {
      agent: def.agent,
      nodeId,
      mode: result.mode,
      finishedAt: new Date().toISOString(),
      durationMs,
      summary: result.summary,
      payload: result.payload,
    };
    await store.putArtifact(runId, artifact);
    const fresh = (await store.getRun(runId))!;
    await store.mergeRunJson(runId, "nodes", {
      [nodeId]: { ...fresh.nodes[nodeId], status: "completed", finishedAt: new Date().toISOString(), durationMs },
    });
    await store.mergeRunJson(runId, "agent_status", { [def.agent]: "completed" });
    await store.mergeRunJson(runId, "agent_last_action", { [def.agent]: result.summary.slice(0, 140) });
    await flushUsageDelta(runId);
    await markTasks(runId, nodeId, "done");
    await emitEvent(runId, { type: "node_completed", agent: def.agent, nodeId, title: `${def.label} — completed`, detail: result.summary, data: { durationMs, mode: result.mode } });

    // A repair invalidates the previous QA result and schedules real QA again.
    if (nodeId === "fix") {
      await store.deleteArtifacts(runId, ["qa"]);
      const afterRepair = await store.getRun(runId);
      const qaNode = afterRepair?.nodes.qa;
      if (qaNode) await store.mergeRunJson(runId, "nodes", {
        qa: { ...qaNode, status: "pending", startedAt: null, finishedAt: null, durationMs: null, error: null },
      });
      await emitEvent(runId, { type: "agent_message", agent: "developer", nodeId: "fix",
        title: "Repair complete — QA requeued",
        detail: "Previous QA report invalidated; QA will verify the patched files." });
    }

    // Human-in-the-loop gate: architecture approval (opt-in per project).
    // Fires on every architecture completion while no approval is pending,
    // so a "request changes" rework gets re-approved too.
    if (nodeId === "architecture") {
      const project = await store.getProject(run.projectId);
      const latest = await store.getRun(runId);
      if (project?.requireApproval && !latest?.approval) {
        await requestApproval(runId, {
          id: newId("apr"),
          nodeId: "architecture",
          title: "Approve architecture blueprint",
          details: await buildArchitectureApprovalDetails(runId),
          options: [
            { id: "approve", label: "Approve & continue" },
            { id: "changes", label: "Request changes" },
          ],
          requestedAt: new Date().toISOString(),
        });
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const current = await store.getRun(runId);
    const cancelled = current?.cancelRequested || current?.status === "cancelled";
    if (cancelled && current) {
      await store.mergeRunJson(runId, "nodes", {
        [nodeId]: { ...current.nodes[nodeId], status: "failed", error: "Cancelled", finishedAt: new Date().toISOString() },
      });
      await store.mergeRunJson(runId, "agent_status", { [def.agent]: "failed" });
      await emitEvent(runId, { type: "node_failed", agent: def.agent, nodeId, title: `${def.label} — cancelled`, detail: "Run cancelled by user." });
      return;
    }
    await flushUsageDelta(runId);
    const fresh = (await store.getRun(runId))!;
    if (attempt < def.maxAttempts) {
      await store.mergeRunJson(runId, "nodes", {
        [nodeId]: { ...fresh.nodes[nodeId], status: "pending", error: message },
      });
      await emitEvent(runId, { type: "node_retry", agent: def.agent, nodeId, title: `${def.label} — retrying (${attempt}/${def.maxAttempts})`, detail: message.slice(0, 300) });
    } else {
      await store.mergeRunJson(runId, "nodes", {
        [nodeId]: { ...fresh.nodes[nodeId], status: "failed", error: message, finishedAt: new Date().toISOString() },
      });
      await store.mergeRunJson(runId, "agent_status", { [def.agent]: "failed" });
      await emitEvent(runId, { type: "node_failed", agent: def.agent, nodeId, title: `${def.label} — FAILED`, detail: message.slice(0, 500) });
    }
  } finally {
    clearInterval(cancelPoll);
    active.controllers.delete(nodeId);
  }
}

// Usage tracking: agents call ctx.trackUsage; deltas are flushed per node
// through an atomic server-side increment (never read-modify-write).
const usageDeltas = new Map<string, { llmCalls: number; llmErrors: number; promptTokens?: number; completionTokens?: number }>();

async function flushUsageDelta(runId: string): Promise<void> {
  const delta = usageDeltas.get(runId);
  if (!delta) return;
  usageDeltas.delete(runId);
  await store.bumpUsage(runId, delta);
}

/** Terminal-condition checks run after each wave of node completions. */
async function postNodeChecks(runId: string): Promise<boolean> {
  const run = await store.getRun(runId);
  if (!run) return true;

  // Cancellation always wins over failure interpretation: an aborted stage
  // may legitimately report "failed" checks — the user asked to stop.
  if (run.cancelRequested || run.status === "cancelled") return false;

  const failedNode = Object.values(run.nodes).find((n) => n.status === "failed" && n.error !== "Cancelled");
  if (failedNode && !run.cancelRequested) {
    await finalize(runId, "failed", `Stage "${failedNode.nodeId}" failed: ${failedNode.error ?? "unknown error"}`);
    return true;
  }

  // QA failed and no repair path exists → honest failure (never proceed as if green).
  const qa = run.artifacts.qa?.payload as { verdict?: string; failures?: { message: string }[] } | undefined;
  if (qa?.verdict === "fail") {
    const cfg = getLlmConfig();
    if (run.debugCycles >= run.maxDebugCycles) {
      await finalize(runId, "failed", `QA failed after ${run.debugCycles} repair cycles. ${qa.failures?.[0]?.message ?? ""}`.slice(0, 500));
      return true;
    }
    if (!cfg) {
      await finalize(
        runId,
        "failed",
        "QA detected real failures, and semantic repair requires an LLM API key (not configured). The generated files and full QA report remain available."
      );
      return true;
    }
    // Reuse the repair node for another bounded cycle after QA fails again.
    if (run.nodes.qa?.status === "completed" && run.nodes.fix?.status === "completed") {
      await store.deleteArtifacts(runId, ["fix"]);
      await store.mergeRunJson(runId, "nodes", { fix: {
        ...run.nodes.fix, status: "pending", attempts: 0, startedAt: null,
        finishedAt: null, durationMs: null, error: null,
      } });
      await markTasks(runId, "fix", "todo");
    }
    // else: fix edge will fire
  }

  // CEO verdict fail → terminal.
  const review = run.artifacts.review?.payload as { verdict?: string; verdictReason?: string } | undefined;
  if (review?.verdict === "fail" && !run.cancelRequested) {
    await finalize(runId, "failed", `CEO review verdict: FAIL — ${review.verdictReason ?? "quality bar not met"}`);
    return true;
  }
  return false;
}

async function finalize(runId: string, status: RunState["status"], reason?: string): Promise<void> {
  const run = await store.getRun(runId);
  if (!run) return;
  const now = new Date().toISOString();
  const durationMs = Date.now() - new Date(run.startedAt).getTime();

  // Idempotent across instances: the conditional UPDATE only applies while
  // the run is non-terminal, so exactly one caller wins and emits the event.
  const applied = await store.finalizeRun(runId, {
    status,
    finishedAt: now,
    durationMs,
    currentNodes: [],
    approval: undefined,
  });
  if (!applied) return;

  const projectStatus = status === "completed" ? "completed" : status === "failed" ? "failed" : status === "cancelled" ? "cancelled" : "building";
  await store.updateProject(run.projectId, { status: projectStatus as Project["status"] });

  const type: RunEvent["type"] = status === "completed" ? "run_completed" : status === "failed" ? "run_failed" : "run_cancelled";
  await emitEvent(runId, {
    type,
    agent: "ceo",
    title:
      status === "completed"
        ? "Project delivered 🎉"
        : status === "failed"
          ? "Run failed"
          : "Run cancelled",
    detail:
      status === "completed"
        ? `All stages completed in ${Math.round(durationMs / 1000)}s. Deliverables are available in the workspace.`
        : reason ?? status,
    data: {
      durationMs,
      llmCalls: run.usage.llmCalls,
      llmErrors: run.usage.llmErrors,
      debugCycles: run.debugCycles,
      mode: run.mode,
    },
  });
}

// ── Control surface ──────────────────────────────────────────

/** Returns the summary of the project's still-executing run, if any. */
export async function getActiveRunForProject(projectId: string): Promise<RunSummary | null> {
  const runs = await store.listRunsForProject(projectId);
  return runs.find((r) => ["queued", "running", "paused", "awaiting_approval"].includes(r.status)) ?? null;
}

export type RunControlAction = "pause" | "resume" | "cancel" | "approve" | "request_changes";

export async function control(runId: string, action: RunControlAction, feedback?: string): Promise<{ ok: boolean; message: string }> {
  const run = await store.getRun(runId);
  if (!run) return { ok: false, message: "Run not found" };

  switch (action) {
    case "pause": {
      if (run.status !== "running") return { ok: false, message: `Cannot pause a run in status "${run.status}".` };
      await store.updateRun(runId, { status: "paused", pauseRequested: true });
      const agents = Object.fromEntries(Object.entries(run.agentStatus).map(([k, v]) => [k, v === "working" ? "waiting" : v])) as RunState["agentStatus"];
      await store.updateRun(runId, { agentStatus: agents });
      await emitEvent(runId, { type: "run_paused", agent: "system", title: "Run paused", detail: "The current stage finishes, then the pipeline halts." });
      return { ok: true, message: "Paused after the current stage." };
    }
    case "resume": {
      if (run.status !== "paused") return { ok: false, message: "Run is not paused." };
      await store.updateRun(runId, { status: "running", pauseRequested: false });
      const agents = Object.fromEntries(Object.entries(run.agentStatus).map(([k, v]) => [k, v === "waiting" ? "working" : v])) as RunState["agentStatus"];
      await store.updateRun(runId, { agentStatus: agents });
      await emitEvent(runId, { type: "run_resumed", agent: "system", title: "Run resumed" });
      // The persistent worker will pick up this now-runnable run.
      return { ok: true, message: "Resumed." };
    }
    case "cancel": {
      if (["completed", "failed", "cancelled"].includes(run.status)) return { ok: false, message: `Run already ${run.status}.` };
      // Leave queued runs non-terminal until finalize writes finishedAt/project status.
      await store.updateRun(runId, { cancelRequested: true });
      void (async () => {
        await abortAll(runId);
        const current = await store.getRun(runId);
        if (current && ["queued", "paused", "awaiting_approval"].includes(current.status)) {
          await finalize(runId, "cancelled", "Cancelled by user.");
        }
      })().catch(() => {});
      await emitEvent(runId, { type: "run_cancelled", agent: "system", title: "Cancellation requested", detail: "In-flight stages are being aborted." });
      return { ok: true, message: "Cancellation requested." };
    }
    case "approve": {
      if (run.status !== "awaiting_approval" || !run.approval) return { ok: false, message: "No approval is pending." };
      const approval = run.approval;
      await store.updateRun(runId, {
        status: "running",
        approval: undefined,
        approvalResolvedFor: [...(run.approvalResolvedFor ?? []), approval.nodeId],
      });
      await emitEvent(runId, { type: "approval_resolved", agent: "ceo", nodeId: approval.nodeId, title: `Approved: ${approval.title}`, detail: "Pipeline continuing." });
      // The persistent worker will pick up this now-runnable run.
      return { ok: true, message: "Approved." };
    }
    case "request_changes": {
      if (run.status !== "awaiting_approval" || !run.approval) return { ok: false, message: "No approval is pending." };
      const approval = run.approval;
      if (approval.nodeId !== "architecture") return { ok: false, message: "Only architecture can be reworked in this version." };
      // Reset architecture + everything downstream so the architect re-runs with feedback.
      // (Safe full replacement: the gate made the loop exit before this point.)
      const resetIds = ["architecture", "design", "develop", "qa", "fix", "security", "devops", "review", "deliver"] as WorkflowNodeId[];
      const nodes = { ...run.nodes };
      for (const id of resetIds) {
        nodes[id] = { nodeId: id, status: "pending", attempts: id === "architecture" ? 0 : nodes[id]?.attempts ?? 0 };
      }
      await store.deleteArtifacts(runId, resetIds);
      await store.updateRun(runId, {
        nodes,
        status: "running",
        approval: undefined,
        approvalResolvedFor: [...(run.approvalResolvedFor ?? []), approval.nodeId + ":changes"],
        architectureFeedback: feedback?.slice(0, 2000),
      });
      await emitEvent(runId, {
        type: "approval_resolved",
        agent: "ceo",
        nodeId: approval.nodeId,
        title: "Changes requested — architecture rework",
        detail: feedback ? `User feedback: ${feedback.slice(0, 300)}` : "Architect will revise the blueprint.",
      });
      // The persistent worker will pick up this now-runnable run.
      return { ok: true, message: "Architecture rework queued." };
    }
  }
}

async function abortAll(runId: string) {
  const active = activeRuns.get(runId);
  if (!active) return;
  for (const ctrl of active.controllers.values()) ctrl.abort();
}

async function requestApproval(runId: string, approval: NonNullable<RunState["approval"]>) {
  const run = await store.getRun(runId);
  if (!run) return;
  await store.updateRun(runId, { status: "awaiting_approval", approval });
  const agents = Object.fromEntries(Object.entries(run.agentStatus).map(([k, v]) => [k, v === "working" ? "waiting" : v])) as RunState["agentStatus"];
  await store.updateRun(runId, { agentStatus: agents });
  await emitEvent(runId, { type: "approval_requested", agent: "ceo", nodeId: approval.nodeId, title: approval.title, detail: approval.details.slice(0, 500), data: { options: approval.options } });
}

async function buildArchitectureApprovalDetails(runId: string): Promise<string> {
  const run = await store.getRun(runId);
  const art = run?.artifacts.architecture;
  if (!art) return "Architecture artifact not available.";
  const payload = art.payload as { stack?: Record<string, string>; decisions?: { decision: string; rationale: string }[] };
  const stack = payload.stack
    ? Object.entries(payload.stack).map(([k, v]) => `${k}: ${v}`).join(" · ")
    : "";
  const decisions = (payload.decisions ?? []).slice(0, 3).map((d) => `• ${d.decision} — ${d.rationale}`).join("\n");
  return `${art.summary}\n\n${stack}\n${decisions ? "\nKey decisions:\n" + decisions : ""}`;
}

async function markTasks(runId: string, nodeId: WorkflowNodeId, status: "todo" | "in_progress" | "done") {
  const run = await store.getRun(runId);
  if (!run) return;
  const planning = run.artifacts.planning?.payload as { tasks?: { id: string; nodeId?: string; status?: string }[] } | undefined;
  if (!planning?.tasks || !run.artifacts.planning) return;
  let changed = false;
  const tasks = planning.tasks.map((t) => {
    if (t.nodeId === nodeId && t.status !== status) {
      changed = true;
      return { ...t, status };
    }
    return t;
  });
  if (!changed) return;
  await store.putArtifact(runId, {
    ...run.artifacts.planning,
    payload: { ...planning, tasks },
  });
}

// ── Context builder ──────────────────────────────────────────

async function buildContext(runId: string, signal: AbortSignal): Promise<AgentContext> {
  const run = await store.getRun(runId);
  if (!run) throw new Error("Run not found");
  const project = await store.getProject(run.projectId);
  if (!project) throw new Error("Project not found for run");
  const intakePlan = run.artifacts.intake?.payload as { plan?: unknown } | undefined;

  const ctx: AgentContext = {
    runId,
    projectId: project.id,
    project,
    idea: project.idea,
    audience: project.audience,
    artifacts: run.artifacts,
    plan: (intakePlan?.plan as AgentContext["plan"]) ?? null,
    feedback: run.architectureFeedback,
    signal,
    loadFiles: () => readGeneratedFileMap(project.id),
    saveFiles: (files) => saveGeneratedFiles(project.id, runId, files),
    scratchDir: async () => {
      // Ephemeral, per-invocation scratch — the durable copy is Supabase.
      const files = await readGeneratedFileMap(project.id);
      return materializeFiles(projectScratchDir(project.id, runId), files.map((f) => ({ path: f.path, content: f.content })));
    },
    emit: (type, title, detail, data, agent) => {
      // Fire-and-forget for agent chatter; ordering of stage lifecycle
      // events is guaranteed because the engine awaits its own emits.
      void emitEvent(runId, { type, agent, title, detail, data }).catch(() => {});
    },
    trackUsage: (delta) => {
      const d = usageDeltas.get(runId) ?? { llmCalls: 0, llmErrors: 0 };
      d.llmCalls += delta.llmCalls ?? 0;
      d.llmErrors += delta.llmErrors ?? 0;
      d.promptTokens = (d.promptTokens ?? 0) + (delta.promptTokens ?? 0);
      d.completionTokens = (d.completionTokens ?? 0) + (delta.completionTokens ?? 0);
      usageDeltas.set(runId, d);
    },
  };
  return ctx;
}

// ── Timeout helper ───────────────────────────────────────────

function withTimeout<T>(ms: number, work: () => Promise<T>, onTimeout: () => void, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      reject(new Error(label));
    }, ms);
    work().then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}


