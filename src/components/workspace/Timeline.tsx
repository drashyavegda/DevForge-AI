"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, BadgeCheck, Bot, CheckCircle2, FileCode2, FlaskConical, Info, Loader2,
  Package, Pause, Play, RotateCw, ShieldCheck, Workflow, Wrench, XCircle,
} from "lucide-react";
import { Progress, StatusDot } from "@/components/ui/primitives";
import { fmtClock } from "@/lib/client";
import { AGENT_REGISTRY } from "@/lib/types";
import type { RunEvent } from "@/lib/types";

const AGENT_EMOJI: Record<string, string> = Object.fromEntries(AGENT_REGISTRY.map((a) => [a.id, a.emoji]));
AGENT_EMOJI.system = "⚙️";

interface TypeStyle {
  icon: React.ReactNode;
  color: string;
}

function styleFor(ev: RunEvent): TypeStyle {
  switch (ev.type) {
    case "run_started": return { icon: <Play size={13} />, color: "text-electric-400" };
    case "run_completed": return { icon: <CheckCircle2 size={13} />, color: "text-emerald-400" };
    case "run_failed": return { icon: <XCircle size={13} />, color: "text-red-400" };
    case "run_cancelled": return { icon: <XCircle size={13} />, color: "text-slate-400" };
    case "run_paused": return { icon: <Pause size={13} />, color: "text-amber-400" };
    case "run_resumed": return { icon: <Play size={13} />, color: "text-emerald-400" };
    case "node_started": return { icon: <Loader2 size={13} className="animate-spin" />, color: "text-blue-400" };
    case "node_completed": return { icon: <CheckCircle2 size={13} />, color: "text-emerald-400" };
    case "node_failed": return { icon: <XCircle size={13} />, color: "text-red-400" };
    case "node_retry": return { icon: <RotateCw size={13} />, color: "text-amber-400" };
    case "agent_thinking": return { icon: <Bot size={13} />, color: "text-violet-400" };
    case "agent_message": return { icon: <Info size={13} />, color: "text-slate-400" };
    case "tasks_created": return { icon: <Workflow size={13} />, color: "text-blue-400" };
    case "files_generated": return { icon: <FileCode2 size={13} />, color: "text-emerald-400" };
    case "test_report": return { icon: <FlaskConical size={13} />, color: (ev.data?.verdict === "pass" ? "text-emerald-400" : "text-red-400") };
    case "security_report": return { icon: <ShieldCheck size={13} />, color: "text-cyan-400" };
    case "debug_cycle": return { icon: <Wrench size={13} />, color: "text-amber-400" };
    case "approval_requested": return { icon: <BadgeCheck size={13} />, color: "text-amber-400" };
    case "approval_resolved": return { icon: <BadgeCheck size={13} />, color: "text-emerald-400" };
    case "artifact_ready": return { icon: <Package size={13} />, color: "text-cyan-400" };
    case "run_mode": return { icon: <Bot size={13} />, color: "text-slate-400" };
    case "error": return { icon: <AlertTriangle size={13} />, color: "text-red-400" };
    default: return { icon: <Info size={13} />, color: "text-slate-400" };
  }
}

export function Timeline({ events, connected, completedNodes, totalNodes }: { events: RunEvent[]; connected: boolean; completedNodes: number; totalNodes: number }) {
  const [filter, setFilter] = useState<string>("all");
  const [follow, setFollow] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(
    () => (filter === "all" ? events : events.filter((e) => e.agent === filter)),
    [events, filter]
  );

  useEffect(() => {
    if (follow && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [filtered.length, follow]);

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-500/10 p-4">
        <div className="flex items-center gap-3">
          <span className={`flex items-center gap-1.5 text-xs font-semibold ${connected ? "text-emerald-400" : "text-amber-400"}`}>
            <span className={`dot ${connected ? "dot-completed" : "dot-waiting"}`} /> {connected ? "LIVE" : "reconnecting…"}
          </span>
          <span className="text-xs text-slate-500 tabular-nums">{events.length} events</span>
        </div>
        <div className="flex items-center gap-3">
          <div className="w-40"><Progress value={(completedNodes / totalNodes) * 100} tone="blue" /></div>
          <select className="input !w-auto !py-1.5 text-xs" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter events by agent">
            <option value="all">All agents</option>
            <option value="system">System</option>
            {AGENT_REGISTRY.map((a) => (
              <option key={a.id} value={a.id}>{a.emoji} {a.name}</option>
            ))}
          </select>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-400">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} className="h-3.5 w-3.5 accent-[#4f7cff]" />
            auto-scroll
          </label>
        </div>
      </div>

      <div ref={scrollRef} className="max-h-[62vh] overflow-y-auto p-4" style={{ scrollbarGutter: "stable" }}>
        {filtered.length === 0 && (
          <div className="py-14 text-center text-sm text-slate-500">
            {events.length === 0 ? "No events yet. Start a build and the company gets to work." : "No events from this agent yet."}
          </div>
        )}
        <ol className="relative space-y-0 border-l border-slate-500/15 pl-0">
          {filtered.map((ev) => {
            const s = styleFor(ev);
            const emoji = AGENT_EMOJI[ev.agent ?? "system"] ?? "⚙️";
            return (
              <li key={ev.id} className="relative flex gap-3 py-2.5 pl-5">
                <span className="absolute -left-[9px] top-3.5 grid h-[18px] w-[18px] place-items-center rounded-full border border-slate-500/20 bg-[#0d1017] text-[10px]">
                  {emoji}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className={`shrink-0 ${s.color}`}>{s.icon}</span>
                    <span className="text-[13px] font-semibold text-slate-200">{ev.title}</span>
                    <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-slate-600">{fmtClock(ev.at)}</span>
                  </div>
                  {ev.detail && (
                    <p className={`mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-slate-400 ${ev.type === "error" || ev.type === "node_failed" ? "text-red-300/90" : ""}`}>
                      {ev.detail.length > 700 ? ev.detail.slice(0, 700) + "…" : ev.detail}
                    </p>
                  )}
                  {ev.type === "files_generated" && Array.isArray(ev.data?.sample) && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {(ev.data.sample as string[]).map((p) => <span key={p} className="chip !text-[10px]">{p}</span>)}
                    </div>
                  )}
                  {ev.type === "test_report" && Array.isArray(ev.data?.checks) && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {(ev.data.checks as { name: string; passed: boolean }[]).map((c) => (
                        <span key={c.name} className={`chip !text-[10px] ${c.passed ? "!border-emerald-500/30 !text-emerald-300" : "!border-red-500/30 !text-red-300"}`}>
                          <StatusDot status={c.passed ? "pass" : "fail"} /> {c.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
