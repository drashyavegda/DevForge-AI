"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  Activity, ArrowRight, CheckCircle2, Hammer, Loader2, Plus, Rocket, Trash2, Zap, AlertTriangle,
} from "lucide-react";
import { AGENT_REGISTRY } from "@/lib/types";
import type { RunState } from "@/lib/types";
import { apiDelete, apiGet, DEMO_IDEAS, apiPost, fmtDuration, timeAgo } from "@/lib/client";
import { Badge, EmptyState, Modal, SectionTitle, Spinner, StatusDot, statusTone } from "@/components/ui/primitives";

interface ProjectWithRun {
  id: string;
  name: string;
  idea: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  sample?: boolean;
  latestRunId?: string;
  latestRun: { id: string; status: string; mode: string; startedAt: string; finishedAt?: string; durationMs?: number; debugCycles: number } | null;
}

interface Health {
  engine: { mode: string; label: string; provider: string | null; model: string | null };
  integrations: { github: string };
}

const ACTIVE = new Set(["queued", "running", "paused", "awaiting_approval", "building"]);

export default function DashboardPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectWithRun[] | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectWithRun | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [activeRun, setActiveRun] = useState<RunState | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiGet<{ projects: ProjectWithRun[] }>("/api/projects");
      setProjects(data.projects);
      setError(null);
      // Pull the REAL per-agent statuses from the first active run.
      const active = data.projects.find((p) => p.latestRun && ACTIVE.has(p.latestRun.status));
      if (active?.latestRun) {
        try {
          const runData = await apiGet<{ run: RunState }>(`/api/runs/${active.latestRun.id}`);
          setActiveRun(runData.run);
        } catch {
          setActiveRun(null);
        }
      } else {
        setActiveRun(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load projects");
    }
  }, []);

  useEffect(() => {
    void load();
    fetch("/api/health", { cache: "no-store" }).then((r) => r.json()).then(setHealth).catch(() => {});
    const t = setInterval(() => {
      void load();
    }, 4000);
    return () => clearInterval(t);
  }, [load]);

  const startDemo = async () => {
    setDemoBusy(true);
    try {
      const res = await apiPost<{ project: { id: string }; run: { id: string } }>("/api/projects", {
        idea: DEMO_IDEAS[0].idea,
        name: "FinFlow (demo)",
        projectType: "web-app",
        autoStart: true,
      });
      router.push(`/projects/${res.project.id}?run=${res.run.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo failed to start");
      setDemoBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiDelete(`/api/projects/${deleteTarget.id}`);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  };

  const list = projects ?? [];
  const completed = list.filter((p) => p.status === "completed").length;
  const building = list.filter((p) => ACTIVE.has(p.status) || p.latestRun?.status === "running").length;
  const failed = list.filter((p) => p.status === "failed").length;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-slate-500/10 bg-[#07080d]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-electric-500 to-violetx-500 text-lg shadow-glow">⚡</span>
            <span className="text-lg font-extrabold tracking-tight">DevForge <span className="bg-gradient-to-r from-electric-400 to-violetx-400 bg-clip-text text-transparent">AI</span></span>
          </Link>
          <div className="flex items-center gap-3">
            {health && (
              <Badge tone={health.engine.mode === "live-llm" ? "green" : "amber"}>
                {health.engine.mode === "live-llm" ? `LLM: ${health.engine.provider}/${health.engine.model}` : "Deterministic engine"}
              </Badge>
            )}
            <Link href="/new" className="btn-primary !px-4 !py-2 text-sm">
              <Plus size={15} /> New project
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-8">
        {error && (
          <div className="mb-5 flex items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            <AlertTriangle size={16} /> {error}
            <button className="ml-auto text-xs underline" onClick={() => setError(null)}>dismiss</button>
          </div>
        )}

        {/* Stats */}
        <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            { label: "Total projects", value: list.length, icon: <Activity size={17} />, tone: "text-electric-400" },
            { label: "Completed", value: completed, icon: <CheckCircle2 size={17} />, tone: "text-emerald-400" },
            { label: "In the build floor", value: building, icon: <Hammer size={17} />, tone: "text-amber-400" },
            { label: "Failed runs", value: failed, icon: <AlertTriangle size={17} />, tone: "text-red-400" },
          ].map((s) => (
            <div key={s.label} className="card p-4">
              <div className={`mb-2 ${s.tone}`}>{s.icon}</div>
              <div className="text-2xl font-extrabold tabular-nums">{projects ? s.value : <Spinner className="text-slate-600" />}</div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{s.label}</div>
            </div>
          ))}
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Projects */}
          <div className="lg:col-span-2">
            <SectionTitle action={<Link href="/new" className="text-xs font-semibold text-electric-400 hover:underline">+ new project</Link>}>
              Your projects
            </SectionTitle>

            {!projects && (
              <div className="card flex items-center gap-3 p-6 text-sm text-slate-400"><Spinner /> Loading projects…</div>
            )}

            {projects && list.length === 0 && (
              <EmptyState
                icon={<Rocket size={30} />}
                title="No projects yet"
                hint="Describe an idea and the AI company will plan, build, test and package a real application for you."
              />
            )}

            <div className="space-y-3">
              {list.map((p) => (
                <div key={p.id} className="card card-hover p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <Link href={`/projects/${p.id}`} className="text-base font-bold hover:text-electric-300">
                          {p.name}
                        </Link>
                        <Badge tone={statusTone(p.status)}>{p.status.replace("_", " ")}</Badge>
                        {p.latestRun && <Badge tone={p.latestRun.mode === "live-llm" ? "violet" : "neutral"}>{p.latestRun.mode === "live-llm" ? "live LLM" : "deterministic"}</Badge>}
                        {p.sample && <Badge tone="cyan">sample</Badge>}
                      </div>
                      <p className="line-clamp-2 text-[13px] text-slate-400">{p.idea.replace(/\n+/g, " ").slice(0, 220)}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                        <span>created {timeAgo(p.createdAt)}</span>
                        {p.latestRun && (
                          <>
                            <span className="flex items-center gap-1"><StatusDot status={p.latestRun.status} /> {p.latestRun.status.replace("_", " ")}</span>
                            <span>duration {fmtDuration(p.latestRun.durationMs)}</span>
                            {p.latestRun.debugCycles > 0 && <span className="text-amber-400">{p.latestRun.debugCycles} repair cycle(s)</span>}
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Link href={`/projects/${p.id}`} className="btn-ghost !px-3 !py-1.5 text-xs">
                        Open <ArrowRight size={13} />
                      </Link>
                      <button onClick={() => setDeleteTarget(p)} className="btn-danger !px-2.5 !py-1.5 text-xs" aria-label={`Delete ${p.name}`}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right rail */}
          <div className="space-y-6">
            {/* Demo */}
            <div className="card relative overflow-hidden p-5">
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-electric-500/10 to-violetx-500/10" />
              <div className="relative">
                <div className="mb-2 flex items-center gap-2 font-bold"><Zap size={16} className="text-amber-400" /> Sample project</div>
                <p className="mb-4 text-[13px] leading-relaxed text-slate-400">
                  “Build a modern personal finance management application.” — kick off a <strong className="text-slate-200">genuine live execution</strong> of the full pipeline and watch every department work.
                </p>
                <button onClick={startDemo} disabled={demoBusy} className="btn-primary w-full">
                  {demoBusy ? <Loader2 className="animate-spin" size={15} /> : <Rocket size={15} />}
                  {demoBusy ? "Starting…" : "Run demo build (live)"}
                </button>
              </div>
            </div>

            {/* Agent availability — REAL statuses from the active run */}
            <div className="card p-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-bold uppercase tracking-widest text-slate-400">Agent floor</span>
                <span className="chip">{activeRun ? "live run" : "standby"}</span>
              </div>
              <div className="space-y-2">
                {AGENT_REGISTRY.map((a) => {
                  const st = activeRun?.agentStatus?.[a.id] ?? "idle";
                  const last = activeRun?.agentLastAction?.[a.id];
                  return (
                    <div key={a.id} className="flex items-center gap-2.5 text-[13px]" title={last ?? undefined}>
                      <StatusDot status={st} />
                      <span className="w-6 text-center">{a.emoji}</span>
                      <span className="font-medium text-slate-300">{a.name}</span>
                      <span className="ml-auto max-w-[45%] truncate text-right text-[11px] text-slate-500">
                        {st === "idle" ? "idle" : st === "working" ? last ?? "working…" : st}
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="mt-3 border-t border-slate-500/10 pt-2 text-[11px] text-slate-600">
                Statuses come from the live engine state of the current run — open any project for the full floor view.
              </p>
            </div>

            {/* Recent activity */}
            <div className="card p-5">
              <div className="mb-3 text-sm font-bold uppercase tracking-widest text-slate-400">Recent activity</div>
              {list.length === 0 && <p className="text-[13px] text-slate-500">Nothing yet — activity appears here once a run starts.</p>}
              <div className="space-y-2.5">
                {list.slice(0, 5).map((p) => (
                  <div key={p.id} className="flex items-center gap-2.5 text-[13px]">
                    <StatusDot status={p.latestRun?.status ?? p.status} />
                    <Link href={`/projects/${p.id}`} className="truncate font-medium text-slate-300 hover:text-electric-300">{p.name}</Link>
                    <span className="ml-auto shrink-0 text-[11px] text-slate-500">{timeAgo(p.updatedAt)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </main>

      <Modal open={!!deleteTarget} onClose={() => !deleting && setDeleteTarget(null)} title="Delete project?">
        <p className="mb-5 text-sm text-slate-400">
          <strong className="text-slate-200">{deleteTarget?.name}</strong> and all its generated files, reports and runs will be permanently removed. This cannot be undone.
        </p>
        <div className="flex justify-end gap-3">
          <button className="btn-ghost" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</button>
          <button className="btn-danger" onClick={confirmDelete} disabled={deleting}>
            {deleting ? <Loader2 className="animate-spin" size={15} /> : <Trash2 size={15} />} Delete
          </button>
        </div>
      </Modal>
    </div>
  );
}


