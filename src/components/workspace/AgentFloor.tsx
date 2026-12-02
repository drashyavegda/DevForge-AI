"use client";
import { FileText } from "lucide-react";
import { Badge, EmptyState, StatusDot } from "@/components/ui/primitives";
import { AGENT_REGISTRY } from "@/lib/types";
import type { AgentId, RunState } from "@/lib/types";

const NODE_AGENT: Record<string, AgentId> = {
  intake: "ceo", planning: "pm", research: "research", architecture: "architect",
  design: "designer", develop: "developer", qa: "qa", fix: "developer",
  security: "security", devops: "devops", review: "ceo", deliver: "devops",
};



export function AgentFloor({ run, onViewOutput }: { run: RunState | null; onViewOutput: () => void }) {
  if (!run) {
    return <EmptyState icon="🏢" title="The floor is quiet" hint="Agent statuses appear here during a live run — driven by real backend execution state, not decoration." />;
  }

  // Which node is each agent on right now?
  const currentNodeOf = (agent: AgentId): string | null => {
    const running = Object.values(run.nodes).find((n) => n.status === "running" && NODE_AGENT[n.nodeId] === agent);
    return running ? running.nodeId : null;
  };
  const hasOutputOf = (agent: AgentId): boolean =>
    Object.entries(run.artifacts).some(([nodeId, art]) => art.agent === agent || NODE_AGENT[nodeId] === agent);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-slate-400">
          Nine specialized departments. Every status below reflects the <strong className="text-slate-200">actual engine state</strong> of run{" "}
          <code className="text-[11px] text-slate-500">{run.id.slice(0, 10)}…</code>.
        </p>
        <div className="flex items-center gap-3 text-[11px] text-slate-500">
          <span className="flex items-center gap-1"><span className="dot dot-idle" /> idle</span>
          <span className="flex items-center gap-1"><span className="dot dot-working" /> working</span>
          <span className="flex items-center gap-1"><span className="dot dot-waiting" /> waiting</span>
          <span className="flex items-center gap-1"><span className="dot dot-completed" /> completed</span>
          <span className="flex items-center gap-1"><span className="dot dot-failed" /> failed</span>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {AGENT_REGISTRY.map((agent) => {
          const status = run.agentStatus?.[agent.id] ?? "idle";
          const lastAction = run.agentLastAction?.[agent.id] ?? "Awaiting work";
          const currentNode = currentNodeOf(agent.id);
          const hasOutput = hasOutputOf(agent.id);
          const isWorking = status === "working";
          return (
            <div
              key={agent.id}
              className={`card p-5 transition-all ${isWorking ? "border-electric-500/40 shadow-glow" : ""}`}
            >
              <div className="mb-3 flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <span className={`grid h-12 w-12 place-items-center rounded-xl border text-2xl ${isWorking ? "border-electric-500/40 bg-electric-500/10 pulse-ring" : "border-slate-500/15 bg-slate-500/5"}`}>
                    {agent.emoji}
                  </span>
                  <div>
                    <div className="font-bold leading-tight">{agent.name}</div>
                    <div className="text-[11px] text-slate-500">{agent.department}</div>
                  </div>
                </div>
                <Badge tone={statusToneOf(status)} className="uppercase tracking-wide">
                  <StatusDot status={status} /> {status}
                </Badge>
              </div>

              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">Current task</div>
              <div className="mb-3 min-h-[20px] text-[13px] text-slate-300">
                {currentNode ? <span className="text-electric-300">▶ executing “{currentNode}” stage…</span> : status === "completed" ? <span className="text-emerald-300/90">Stage complete ✓</span> : status === "failed" ? <span className="text-red-300">Stage failed</span> : status === "waiting" ? <span className="text-amber-300">Holding — pipeline paused/awaiting approval</span> : <span className="text-slate-500">Idle</span>}
              </div>

              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">Last action</div>
              <p className="mb-3 line-clamp-2 min-h-[34px] text-[12.5px] leading-relaxed text-slate-400">{lastAction}</p>

              <button
                className={`btn w-full !py-1.5 text-xs ${hasOutput ? "btn-ghost" : "btn-ghost opacity-40"}`}
                onClick={onViewOutput}
                disabled={!hasOutput}
                title={hasOutput ? "Open department outputs" : "No outputs yet"}
              >
                <FileText size={13} /> {hasOutput ? "View outputs" : "No output yet"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function statusToneOf(status: string): string {
  switch (status) {
    case "completed": return "green";
    case "failed": return "red";
    case "working": return "blue";
    case "waiting": return "amber";
    default: return "neutral";
  }
}
