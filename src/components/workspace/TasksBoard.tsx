"use client";
import { useMemo } from "react";
import { CircleDashed, Loader2, CheckCircle2 } from "lucide-react";
import { Badge, EmptyState, StatusDot, statusTone } from "@/components/ui/primitives";
import { AGENT_REGISTRY } from "@/lib/types";
import type { RunState } from "@/lib/types";

interface Task {
  id: string;
  title: string;
  assignee: string;
  dependsOn: string[];
  priority: "p0" | "p1" | "p2";
  status: "todo" | "in_progress" | "done" | "blocked";
  milestone: string;
  nodeId?: string | null;
}
interface Milestone { id: string; name: string; target: string }
interface PlanningPayload { milestones: Milestone[]; tasks: Task[] }

const agentById = Object.fromEntries(AGENT_REGISTRY.map((a) => [a.id, a]));

export function TasksBoard({ run }: { run: RunState | null }) {
  const planning = run?.artifacts.planning?.payload as PlanningPayload | undefined;

  const stats = useMemo(() => {
    const tasks = planning?.tasks ?? [];
    return {
      total: tasks.length,
      done: tasks.filter((t) => t.status === "done").length,
      active: tasks.filter((t) => t.status === "in_progress").length,
      blocked: tasks.filter((t) => t.status === "blocked").length,
    };
  }, [planning]);

  if (!planning) {
    return <EmptyState icon={<CircleDashed size={28} />} title="No tasks yet" hint="The Project Manager agent creates milestones, tasks and the dependency graph during the planning stage — this board updates live." />;
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Total tasks", value: stats.total, tone: "text-slate-200" },
          { label: "In progress", value: stats.active, tone: "text-blue-300" },
          { label: "Completed", value: stats.done, tone: "text-emerald-300" },
          { label: "Blocked", value: stats.blocked, tone: "text-red-300" },
        ].map((s) => (
          <div key={s.label} className="card p-4 text-center">
            <div className={`text-2xl font-extrabold tabular-nums ${s.tone}`}>{s.value}</div>
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">{s.label}</div>
          </div>
        ))}
      </div>

      {planning.milestones.map((ms) => {
        const tasks = planning.tasks.filter((t) => t.milestone === ms.id);
        if (!tasks.length) return null;
        const msDone = tasks.every((t) => t.status === "done");
        const msActive = tasks.some((t) => t.status === "in_progress");
        return (
          <div key={ms.id} className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-500/10 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <StatusDot status={msDone ? "completed" : msActive ? "in_progress" : "todo"} />
                <span className="font-bold">{ms.id} · {ms.name}</span>
                <Badge tone={statusTone(msDone ? "completed" : msActive ? "running" : "todo")}>
                  {tasks.filter((t) => t.status === "done").length}/{tasks.length}
                </Badge>
              </div>
              <span className="text-[11.5px] text-slate-500">{ms.target}</span>
            </div>
            <div className="divide-y divide-slate-500/10">
              {tasks.map((t) => {
                const agent = agentById[t.assignee];
                return (
                  <div key={t.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <span className="w-14 shrink-0 text-[11px] font-bold tabular-nums text-slate-600">{t.id}</span>
                    {t.status === "done" ? (
                      <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
                    ) : t.status === "in_progress" ? (
                      <Loader2 size={15} className="shrink-0 animate-spin text-blue-400" />
                    ) : (
                      <CircleDashed size={15} className="shrink-0 text-slate-600" />
                    )}
                    <span className={`min-w-0 flex-1 text-[13.5px] ${t.status === "done" ? "text-slate-500 line-through" : "text-slate-200"}`}>{t.title}</span>
                    {t.dependsOn.length > 0 && (
                      <span className="hidden text-[10.5px] text-slate-600 sm:inline" title={`Depends on: ${t.dependsOn.join(", ")}`}>
                        ⟵ {t.dependsOn.join(", ")}
                      </span>
                    )}
                    <Badge tone={t.priority === "p0" ? "red" : t.priority === "p1" ? "amber" : "neutral"}>{t.priority.toUpperCase()}</Badge>
                    {agent && (
                      <span className="chip !py-0.5" title={agent.title}>
                        {agent.emoji} {agent.name}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
