"use client";
// Animated workflow schematic — mirrors the REAL graph the engine runs.
// (Illustrative animation; the live workspace shows actual execution state.)
import { AGENT_REGISTRY } from "@/lib/types";

const STAGES = [
  { agent: "ceo", label: "CEO", sub: "intake & plan" },
  { agent: "pm", label: "PM", sub: "tasks & milestones" },
  { agent: "research", label: "Research", sub: "requirements" },
  { agent: "architect", label: "Architect", sub: "system design" },
  { agent: "designer", label: "Designer", sub: "UI/UX spec" },
  { agent: "developer", label: "Developer", sub: "real code" },
  { agent: "qa", label: "QA", sub: "real tests" },
  { agent: "security", label: "Security", sub: "static scan" },
  { agent: "devops", label: "DevOps", sub: "package & ship" },
];

export function PipelineSchematic() {
  return (
    <div className="card relative overflow-hidden p-5" aria-label="Workflow schematic">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="dot dot-working" />
          <span className="text-xs font-bold uppercase tracking-widest text-slate-400">Orchestration pipeline</span>
        </div>
        <span className="chip">graph engine · 12 stages</span>
      </div>

      <svg viewBox="0 0 860 150" className="w-full" role="img" aria-label="Pipeline from CEO through DevOps">
        <defs>
          <linearGradient id="pipe" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#4f7cff" />
            <stop offset="100%" stopColor="#8b5cf6" />
          </linearGradient>
        </defs>
        {/* connector line */}
        <line x1="30" y1="52" x2="830" y2="52" stroke="url(#pipe)" strokeWidth="2" className="flow-line" opacity="0.8" />
        {STAGES.map((s, i) => {
          const x = 30 + i * ((860 - 60) / (STAGES.length - 1) - 10) + 5;
          const agent = AGENT_REGISTRY.find((a) => a.id === s.agent);
          return (
            <g key={s.agent} className="node-glow" style={{ animationDelay: `${i * 0.22}s` }}>
              <circle cx={x + 22} cy={52} r={20} fill="#10131c" stroke="url(#pipe)" strokeWidth="1.5" />
              <text x={x + 22} y={58} textAnchor="middle" fontSize="15">
                {agent?.emoji}
              </text>
              <text x={x + 22} y={95} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#cbd5e1">
                {s.label}
              </text>
              <text x={x + 22} y={110} textAnchor="middle" fontSize="9.5" fill="#64748b">
                {s.sub}
              </text>
            </g>
          );
        })}
        {/* QA repair loop */}
        <path d="M 505 72 C 505 130, 430 130, 430 72" fill="none" stroke="#fbbf24" strokeWidth="1.4" className="flow-line" opacity="0.7" />
        <text x="467" y="143" textAnchor="middle" fontSize="9" fill="#fbbf24" opacity="0.9">
          autonomous repair loop (≤3 cycles)
        </text>
      </svg>

      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-500/10 pt-3 text-[11px] text-slate-500">
        <span className="chip">structured JSON hand-offs</span>
        <span className="chip">dependency resolution</span>
        <span className="chip">retry & timeout limits</span>
        <span className="chip">pause · cancel · approve</span>
        <span className="chip">append-only event log</span>
      </div>
    </div>
  );
}
