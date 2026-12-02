"use client";
import Link from "next/link";
import { CheckCircle2, Clock, FileCode2, FlaskConical, ShieldCheck, Wrench, Zap, Bot } from "lucide-react";
import { Badge, EmptyState, Progress, SectionTitle, StatusDot, statusTone } from "@/components/ui/primitives";
import { fmtDuration } from "@/lib/client";
import { NODES } from "@/lib/engine/graph-client";
import type { Project, RunState } from "@/lib/types";

interface IntakeArtifact {
  objective?: string;
  businessGoals?: string[];
  successCriteria?: string[];
  risks?: string[];
  plan?: { appName?: string; tagline?: string; domain?: string; entities?: { name: string; plural: string; fields: unknown[] }[]; features?: string[]; targetUsers?: string[] };
  rationale?: string[];
}

export function OverviewTab({ project, run, onGoToTab }: { project: Project | null; run: RunState | null; onGoToTab: (t: "timeline" | "reports" | "deliverables" | "floor") => void }) {
  if (!run) {
    return (
      <EmptyState
        icon={<Bot size={30} />}
        title="No execution yet"
        hint={project ? "Use “Start build” in the header — the CEO agent will take over and every department will engage in real time." : "Project not found."}
      />
    );
  }

  const intake = run.artifacts.intake?.payload as IntakeArtifact | undefined;
  const plan = intake?.plan;
  const qa = run.artifacts.qa?.payload as { verdict?: string; tests?: { passed: number; total: number } } | undefined;
  const sec = run.artifacts.security?.payload as { score?: number } | undefined;
  const dev = run.artifacts.develop?.payload as { files?: unknown[]; totalBytes?: number } | undefined;
  const review = run.artifacts.review?.payload as { verdict?: string } | undefined;

  const doneNodes = Object.values(run.nodes).filter((n) => n.status === "completed" || n.status === "skipped").length;
  const progress = (doneNodes / 12) * 100;

  return (
    <div className="space-y-6">
      {/* Pipeline progress */}
      <div className="card p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <SectionTitle>Pipeline progress</SectionTitle>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="tabular-nums font-bold text-slate-200">{doneNodes}/12</span> stages ·{" "}
            <span className="tabular-nums">{fmtDuration(run.durationMs ?? Date.now() - new Date(run.startedAt).getTime())}</span>
          </div>
        </div>
        <Progress value={progress} tone={run.status === "failed" ? "red" : run.status === "completed" ? "green" : "blue"} />
        <div className="mt-4 flex flex-wrap gap-1.5">
          {NODES.map((n) => {
            const st = run.nodes[n.id]?.status ?? "pending";
            return (
              <span key={n.id} className={`chip ${st === "completed" ? "!border-emerald-500/30 !text-emerald-300" : st === "running" ? "!border-blue-500/40 !text-blue-300" : st === "failed" ? "!border-red-500/30 !text-red-300" : st === "skipped" ? "opacity-45" : ""}`} title={`${n.label}: ${st}`}>
                <StatusDot status={st} /> {n.label}
              </span>
            );
          })}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Idea & plan */}
        <div className="space-y-6 lg:col-span-2">
          <div className="card p-5">
            <SectionTitle>The idea</SectionTitle>
            <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-slate-300">{project?.idea}</p>
          </div>

          {plan && (
            <div className="card p-5">
              <SectionTitle action={plan.domain ? <Badge tone="violet">{plan.domain}</Badge> : undefined}>
                Structured plan {plan.appName ? `· ${plan.appName}` : ""}
              </SectionTitle>
              {plan.tagline && <p className="mb-3 text-sm text-slate-400">{plan.tagline}</p>}
              {intake?.objective && (
                <p className="mb-4 rounded-xl border border-electric-500/20 bg-electric-500/5 p-3 text-[13px] leading-relaxed text-slate-300">
                  <strong className="text-electric-300">CEO objective:</strong> {intake.objective}
                </p>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                {plan.entities && plan.entities.length > 0 && (
                  <div>
                    <div className="label">Data entities</div>
                    <div className="flex flex-wrap gap-1.5">
                      {plan.entities.map((e) => (
                        <Badge key={e.plural} tone="blue">{e.name} · {e.fields.length} fields</Badge>
                      ))}
                    </div>
                  </div>
                )}
                {plan.targetUsers && plan.targetUsers.length > 0 && (
                  <div>
                    <div className="label">Target users</div>
                    <ul className="space-y-1 text-[13px] text-slate-400">
                      {plan.targetUsers.map((u) => <li key={u}>• {u}</li>)}
                    </ul>
                  </div>
                )}
              </div>
              {plan.features && plan.features.length > 0 && (
                <div className="mt-4">
                  <div className="label">Planned features</div>
                  <ul className="grid gap-1.5 sm:grid-cols-2">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-2 text-[13px] text-slate-400">
                        <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-slate-600" /> {f}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {intake?.rationale && intake.rationale.length > 0 && (
                <div className="mt-4 border-t border-slate-500/10 pt-3">
                  <div className="label">Decision transparency — how the plan was produced</div>
                  <ul className="space-y-1 text-[12px] text-slate-500">
                    {intake.rationale.map((r, i) => <li key={i}>→ {r}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}

          {intake?.risks && intake.risks.length > 0 && (
            <div className="card p-5">
              <SectionTitle>Risk register</SectionTitle>
              <ul className="space-y-1.5 text-[13px] text-slate-400">
                {intake.risks.map((r) => <li key={r}>⚠ {r}</li>)}
              </ul>
            </div>
          )}
        </div>

        {/* Stats & gates */}
        <div className="space-y-6">
          <div className="card p-5">
            <SectionTitle>Execution analytics</SectionTitle>
            <div className="grid grid-cols-2 gap-3">
              <Stat icon={<Clock size={14} />} label="Duration" value={fmtDuration(run.durationMs ?? Date.now() - new Date(run.startedAt).getTime())} />
              <Stat icon={<Bot size={14} />} label="LLM calls" value={`${run.usage.llmCalls}${run.usage.llmErrors ? ` (+${run.usage.llmErrors} err)` : ""}`} />
              <Stat icon={<Zap size={14} />} label="Repair cycles" value={String(run.debugCycles)} />
              <Stat icon={<FileCode2 size={14} />} label="Files generated" value={dev?.files ? String(dev.files.length) : "—"} />
              <Stat icon={<FlaskConical size={14} />} label="Unit tests" value={qa?.tests ? `${qa.tests.passed}/${qa.tests.total}` : "—"} />
              <Stat icon={<ShieldCheck size={14} />} label="Security score" value={sec?.score !== undefined ? `${sec.score}/100` : "—"} />
            </div>
            {run.usage.promptTokens !== undefined && (
              <p className="mt-3 text-[11px] text-slate-500">
                Tokens: {run.usage.promptTokens.toLocaleString()} prompt / {(run.usage.completionTokens ?? 0).toLocaleString()} completion (reported by provider).
              </p>
            )}
          </div>

          <div className="card p-5">
            <SectionTitle>Quality gates</SectionTitle>
            <div className="space-y-2.5">
              <Gate ok={qa?.verdict === "pass"} pending={!qa} label="QA — real test execution" value={qa ? qa.verdict?.toUpperCase() : undefined} />
              <Gate ok={(sec?.score ?? 0) >= 90} pending={!sec} label="Security — static analysis" value={sec?.score !== undefined ? `${sec.score}/100` : undefined} />
              <Gate ok={!!run.artifacts.devops} pending={!run.artifacts.devops} label="DevOps — readiness audit" />
              <Gate ok={review?.verdict === "pass"} pending={!review} label="CEO — delivery verdict" value={review?.verdict?.toUpperCase()} />
            </div>
            <div className="mt-4 flex gap-2">
              <button className="btn-ghost flex-1 !py-1.5 text-xs" onClick={() => onGoToTab("reports")}>Open reports</button>
              <Link href="/dashboard" className="btn-ghost flex-1 !py-1.5 text-center text-xs">Dashboard</Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-500/10 bg-slate-500/5 p-3">
      <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
        <span className="text-electric-400">{icon}</span> {label}
      </div>
      <div className="text-sm font-extrabold tabular-nums text-slate-200">{value}</div>
    </div>
  );
}

function Gate({ ok, pending, label, value }: { ok: boolean; pending: boolean; label: string; value?: string }) {
  return (
    <div className="flex items-center gap-2.5 text-[13px]">
      {pending ? <span className="dot dot-idle" /> : ok ? <CheckCircle2 size={15} className="text-emerald-400" /> : <StatusDot status="failed" />}
      <span className={pending ? "text-slate-500" : "text-slate-300"}>{label}</span>
      {value && <Badge tone={pending ? "neutral" : ok ? "green" : "red"} className="ml-auto">{value}</Badge>}
    </div>
  );
}
