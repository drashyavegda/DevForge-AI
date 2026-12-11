"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, Suspense } from "react";
import {
  ArrowLeft, BadgeCheck, Download, Github, Loader2, Pause, Play, XCircle, GitPullRequestArrow,
} from "lucide-react";
import { useRunStream } from "@/hooks/useRunStream";
import { apiGet, apiPost, fmtDuration, timeAgo } from "@/lib/client";
import { Badge, Modal, Spinner, StatusDot, statusTone } from "@/components/ui/primitives";
import { AgentFloor } from "@/components/workspace/AgentFloor";
import { Timeline } from "@/components/workspace/Timeline";
import { TasksBoard } from "@/components/workspace/TasksBoard";
import { FilesExplorer } from "@/components/workspace/FilesExplorer";
import { ReportsView } from "@/components/workspace/ReportsView";
import { Deliverables } from "@/components/workspace/Deliverables";
import { OverviewTab } from "@/components/workspace/OverviewTab";
import type { Project, RunState, WorkflowNodeId } from "@/lib/types";

const TABS = ["overview", "floor", "timeline", "tasks", "files", "reports", "deliverables"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = {
  overview: "Overview",
  floor: "AI Company Floor",
  timeline: "Timeline",
  tasks: "Tasks",
  files: "Generated Files",
  reports: "Reports",
  deliverables: "Deliverables",
};

const ACTIVE = new Set(["queued", "running", "paused", "awaiting_approval"]);

function Workspace() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const projectId = params.id;

  const [project, setProject] = useState<Project | null>(null);
  const [runId, setRunId] = useState<string | null>(searchParams.get("run"));
  const [run, setRun] = useState<RunState | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState<string | null>(searchParams.get("dispatchFailed") === "1" ? "Run created, but worker dispatch failed. Check worker configuration and use Wake worker to retry." : null);
  const [controlBusy, setControlBusy] = useState<string | null>(null);
  const [changesModal, setChangesModal] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [githubAvailable, setGithubAvailable] = useState<boolean | null>(null);

  const { events, runState, connected, done } = useRunStream(runId);

  const refreshRun = useCallback(async () => {
    if (!runId) return;
    try {
      const data = await apiGet<{ run: RunState }>(`/api/runs/${runId}`);
      setRun(data.run);
    } catch { /* SSE will keep us fresh */ }
  }, [runId]);

  const refreshProject = useCallback(async () => {
    try {
      const data = await apiGet<{ project: Project; runs: { id: string }[] }>("/api/projects/" + projectId);
      setProject(data.project);
      if (!runId && data.project.latestRunId) setRunId(data.project.latestRunId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load project");
    }
  }, [projectId, runId]);

  useEffect(() => {
    void refreshProject();
    fetch("/api/health", { cache: "no-store" })
      .then((r) => r.json())
      .then((h: { integrations: { github: string } }) => setGithubAvailable(h.integrations.github === "available"))
      .catch(() => setGithubAvailable(false));
  }, [refreshProject]);

  useEffect(() => {
    if (runState) setRun(runState);
  }, [runState]);

  useEffect(() => {
    if (!runId) return;
    void refreshRun();
    const t = setInterval(() => {
      const current = run;
      if (!current || !ACTIVE.has(current.status)) {
        clearInterval(t);
        return;
      }
      void refreshRun();
    }, 5000);
    return () => clearInterval(t);
  }, [runId, refreshRun, run?.status]);

  const doControl = async (action: "pause" | "resume" | "cancel" | "approve", feedbackText?: string) => {
    if (!runId) return;
    setControlBusy(action);
    setError(null);
    try {
      const result = await apiPost<{ workerDispatch?: { ok: boolean; error?: string } }>(`/api/runs/${runId}/control`, { action, feedback: feedbackText });
      if (result.workerDispatch && !result.workerDispatch.ok) {
        setError(`Run state updated, but worker dispatch failed: ${result.workerDispatch.error ?? "unknown error"}. Use Wake worker to retry.`);
      }
      if (action === "approve") setChangesModal(false);
      await new Promise((r) => setTimeout(r, 350));
      await refreshRun();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Control action failed");
    } finally {
      setControlBusy(null);
    }
  };

  const requestChanges = async () => {
    if (!runId) return;
    setControlBusy("request_changes");
    try {
      await apiPost(`/api/runs/${runId}/control`, { action: "request_changes", feedback });
      setChangesModal(false);
      setFeedback("");
      await refreshRun();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to request changes");
    } finally {
      setControlBusy(null);
    }
  };

  const status = run?.status ?? project?.status ?? "draft";
  const isActive = ACTIVE.has(status);
  const awaitingApproval = run?.status === "awaiting_approval" && !!run.approval;

  const completedNodes = useMemo(() => {
    if (!run) return 0;
    return Object.values(run.nodes).filter((n) => n.status === "completed" || n.status === "skipped").length;
  }, [run]);
  const totalNodes = 12;

  if (!project && !error) {
    return (
      <div className="grid min-h-screen place-items-center">
        <Spinner className="text-slate-500" />
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-slate-500/10 bg-[#07080d]/85 backdrop-blur-xl">
        <div className="mx-auto max-w-7xl px-5">
          <div className="flex h-16 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <Link href="/dashboard" className="shrink-0 text-slate-500 transition hover:text-white" aria-label="Back to dashboard">
                <ArrowLeft size={17} />
              </Link>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate text-base font-extrabold">{project?.name ?? "Project"}</h1>
                  <Badge tone={statusTone(status)}>{status.replace("_", " ")}</Badge>
                  {run && (
                    <Badge tone={run.mode === "live-llm" ? "violet" : "neutral"} className="hidden sm:inline-flex">
                      {run.mode === "live-llm" ? `LLM ${run.llmProvider}/${run.llmModel}` : "deterministic engine"}
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  {run && (
                    <>
                      <span className="flex items-center gap-1"><StatusDot status={run.status} /> {run.status.replace("_", " ")}</span>
                      <span>· {fmtDuration(run.durationMs ?? (run.startedAt ? Date.now() - new Date(run.startedAt).getTime() : undefined))} elapsed</span>
                      {run.usage.llmCalls > 0 && <span>· {run.usage.llmCalls} LLM calls</span>}
                      {run.debugCycles > 0 && <span className="text-amber-400">· {run.debugCycles} repair cycles</span>}
                    </>
                  )}
                  {!run && <span>no run yet — start one below</span>}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {(run?.status === "queued" || run?.status === "running") && (
                <button className="btn-primary !px-3 !py-1.5 text-xs" disabled={controlBusy === "worker"}
                  onClick={async () => {
                    setControlBusy("worker"); setError(null);
                    try {
                      const res = await apiPost<{ run: RunState }>(`/api/projects/${projectId}/run`, { retryWorker: true });
                      setRunId(res.run.id); await refreshRun();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not wake the worker");
                    } finally { setControlBusy(null); }
                  }}>
                  {controlBusy === "worker" ? <Loader2 className="animate-spin" size={13} /> : <Play size={13} />} Wake worker
                </button>
              )}
              {isActive && run && (
                <>
                  {run.status === "paused" ? (
                    <button className="btn-ghost !px-3 !py-1.5 text-xs" onClick={() => doControl("resume")} disabled={!!controlBusy}>
                      {controlBusy === "resume" ? <Loader2 className="animate-spin" size={13} /> : <Play size={13} />} Resume
                    </button>
                  ) : (
                    <button className="btn-ghost !px-3 !py-1.5 text-xs" onClick={() => doControl("pause")} disabled={!!controlBusy || run.status !== "running"}>
                      {controlBusy === "pause" ? <Loader2 className="animate-spin" size={13} /> : <Pause size={13} />} Pause
                    </button>
                  )}
                  <button className="btn-danger !px-3 !py-1.5 text-xs" onClick={() => doControl("cancel")} disabled={!!controlBusy}>
                    {controlBusy === "cancel" ? <Loader2 className="animate-spin" size={13} /> : <XCircle size={13} />} Cancel
                  </button>
                </>
              )}
              {!run && project?.status !== "building" && (
                <button
                  className="btn-primary !px-3 !py-1.5 text-xs"
                  onClick={async () => {
                    try {
                      const res = await apiPost<{ run: RunState }>(`/api/projects/${projectId}/run`);
                      setRunId(res.run.id);
                      await refreshRun();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Failed to start run");
                    }
                  }}
                >
                  <Play size={13} /> Start build
                </button>
              )}
              {project?.status === "completed" && (
                <a className="btn-primary !px-3 !py-1.5 text-xs" href={`/api/projects/${projectId}/download`}>
                  <Download size={13} /> ZIP
                </a>
              )}
            </div>
          </div>

          {/* Tabs */}
          <nav className="flex gap-1 overflow-x-auto pb-0" aria-label="Workspace sections">
            {TABS.map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`relative whitespace-nowrap rounded-t-lg px-3.5 py-2.5 text-[13px] font-semibold transition ${
                  tab === t ? "text-white" : "text-slate-500 hover:text-slate-300"
                }`}
                aria-current={tab === t ? "page" : undefined}
              >
                {TAB_LABELS[t]}
                {tab === t && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-gradient-to-r from-electric-500 to-violetx-500" />}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-6">
        {error && (
          <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error} <button className="ml-2 text-xs underline" onClick={() => setError(null)}>dismiss</button>
          </div>
        )}

        {/* Approval banner */}
        {awaitingApproval && run?.approval && (
          <div className="card mb-5 border-amber-500/30 bg-amber-500/5 p-5">
            <div className="mb-2 flex items-center gap-2 font-bold text-amber-300">
              <BadgeCheck size={17} /> Human approval required — {run.approval.title}
            </div>
            <pre className="mb-4 max-h-40 overflow-y-auto whitespace-pre-wrap text-[12.5px] leading-relaxed text-slate-300">{run.approval.details}</pre>
            <div className="flex flex-wrap gap-3">
              <button className="btn-primary" onClick={() => doControl("approve")} disabled={!!controlBusy}>
                {controlBusy === "approve" ? <Loader2 className="animate-spin" size={15} /> : <BadgeCheck size={15} />} Approve & continue
              </button>
              <button className="btn-ghost" onClick={() => setChangesModal(true)} disabled={!!controlBusy}>
                <GitPullRequestArrow size={15} /> Request changes
              </button>
            </div>
          </div>
        )}

        {/* Terminal banner */}
        {run?.status === "completed" && (
          <div className="card mb-5 border-emerald-500/25 bg-emerald-500/5 p-4 text-sm">
            <strong className="text-emerald-300">Build complete.</strong>{" "}
            <span className="text-slate-300">Deliverables are ready in the <button className="font-semibold text-electric-400 underline" onClick={() => setTab("deliverables")}>Deliverables</button> tab — ZIP download, docs and GitHub publishing.</span>
          </div>
        )}
        {run?.status === "failed" && (
          <div className="card mb-5 border-red-500/25 bg-red-500/5 p-4 text-sm">
            <strong className="text-red-300">Run failed.</strong>{" "}
            <span className="text-slate-300">
              The pipeline stopped honestly — see the <button className="font-semibold text-electric-400 underline" onClick={() => setTab("timeline")}>timeline</button> and{" "}
              <button className="font-semibold text-electric-400 underline" onClick={() => setTab("reports")}>reports</button> for exactly what failed and why.
            </span>
          </div>
        )}
        {done && run?.status === "cancelled" && (
          <div className="card mb-5 p-4 text-sm text-slate-300">
            <strong>Run cancelled.</strong> Partial artifacts (if any) remain available in the workspace.
          </div>
        )}

        {/* Tabs content */}
        {tab === "overview" && <OverviewTab project={project} run={run} onGoToTab={setTab} />}
        {tab === "floor" && <AgentFloor run={run} onViewOutput={() => setTab("reports")} />}
        {tab === "timeline" && <Timeline events={events} connected={connected} completedNodes={completedNodes} totalNodes={totalNodes} />}
        {tab === "tasks" && <TasksBoard run={run} />}
        {tab === "files" && <FilesExplorer projectId={projectId} run={run} />}
        {tab === "reports" && <ReportsView run={run} onOpenFiles={() => setTab("files")} />}
        {tab === "deliverables" && (
          <Deliverables projectId={projectId} run={run} githubAvailable={githubAvailable} />
        )}
      </main>

      {/* Request-changes modal */}
      <Modal open={changesModal} onClose={() => setChangesModal(false)} title="Request architecture changes">
        <p className="mb-3 text-sm text-slate-400">
          Tell the Architect what to revise. The architecture stage and everything downstream will re-run with your feedback.
        </p>
        <textarea
          className="input min-h-[110px] resize-y"
          placeholder="e.g. Prefer SQLite over JSON files; add a soft-delete flag to all entities…"
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          maxLength={2000}
        />
        <div className="mt-5 flex justify-end gap-3">
          <button className="btn-ghost" onClick={() => setChangesModal(false)}>Cancel</button>
          <button className="btn-primary" onClick={requestChanges} disabled={controlBusy === "request_changes" || feedback.trim().length < 5}>
            {controlBusy === "request_changes" ? <Loader2 className="animate-spin" size={15} /> : <GitPullRequestArrow size={15} />} Send feedback & rework
          </button>
        </div>
      </Modal>

      <footer className="border-t border-slate-500/10 py-6 text-center text-[11px] text-slate-600">
        Project {projectId.slice(0, 8)}… · run {runId ? runId.slice(0, 8) + "…" : "—"} · last updated {timeAgo(project?.updatedAt)}
      </footer>
    </div>
  );
}

export default function WorkspacePage() {
  return (
    <Suspense fallback={<div className="grid min-h-screen place-items-center"><Spinner className="text-slate-500" /></div>}>
      <Workspace />
    </Suspense>
  );
}

export type { WorkflowNodeId };
