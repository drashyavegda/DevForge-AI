"use client";
import React, { useEffect } from "react";

// ── DevForge UI primitives (hand-built, dependency-light shadcn-style kit) ──

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cx("animate-spin h-4 w-4", className)} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle className="opacity-20" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
      <path className="opacity-90" d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function StatusDot({ status }: { status: "idle" | "working" | "waiting" | "completed" | "failed" | string }) {
  const cls = {
    idle: "dot-idle",
    working: "dot-working",
    waiting: "dot-waiting",
    completed: "dot-completed",
    failed: "dot-failed",
    queued: "dot-idle",
    running: "dot-working",
    paused: "dot-waiting",
    awaiting_approval: "dot-waiting",
    cancelled: "dot-idle",
    pass: "dot-completed",
    fail: "dot-failed",
    done: "dot-completed",
    in_progress: "dot-working",
    todo: "dot-idle",
    blocked: "dot-failed",
  }[status] ?? "dot-idle";
  return <span className={cx("dot", cls)} aria-label={status} />;
}

const badgeTones: Record<string, string> = {
  neutral: "bg-slate-500/10 text-slate-300 border-slate-500/25",
  blue: "bg-blue-500/10 text-blue-300 border-blue-500/30",
  violet: "bg-violet-500/10 text-violet-300 border-violet-500/30",
  green: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
  red: "bg-red-500/10 text-red-300 border-red-500/30",
  amber: "bg-amber-500/10 text-amber-300 border-amber-500/30",
  cyan: "bg-cyan-500/10 text-cyan-300 border-cyan-500/30",
};

export function Badge({ tone = "neutral", children, className }: { tone?: keyof typeof badgeTones | string; children: React.ReactNode; className?: string }) {
  return <span className={cx("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold", badgeTones[tone] ?? badgeTones.neutral, className)}>{children}</span>;
}

export function statusTone(status: string): string {
  switch (status) {
    case "completed": case "pass": case "done": return "green";
    case "failed": case "fail": case "cancelled": return "red";
    case "running": case "building": return "blue";
    case "paused": case "awaiting_approval": case "waiting": return "amber";
    case "queued": case "draft": case "todo": case "idle": return "neutral";
    default: return "neutral";
  }
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title?: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className={cx("card w-full p-6 fade-up", wide ? "max-w-3xl" : "max-w-lg")} style={{ background: "var(--panel-solid)" }}>
        {title && <h3 className="mb-4 text-lg font-bold">{title}</h3>}
        {children}
      </div>
    </div>
  );
}

export function Progress({ value, tone = "blue" }: { value: number; tone?: "blue" | "green" | "red" | "amber" }) {
  const colors: Record<string, string> = {
    blue: "linear-gradient(90deg,#4f7cff,#7c5cf0)",
    green: "linear-gradient(90deg,#10b981,#34d399)",
    red: "linear-gradient(90deg,#ef4444,#f87171)",
    amber: "linear-gradient(90deg,#f59e0b,#fbbf24)",
  };
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-500/15" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: colors[tone] } } />
    </div>
  );
}

export function EmptyState({ icon, title, hint }: { icon?: React.ReactNode; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-500/20 px-6 py-12 text-center">
      {icon && <div className="text-3xl opacity-70">{icon}</div>}
      <div className="text-sm font-semibold text-slate-300">{title}</div>
      {hint && <div className="max-w-sm text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

export function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-sm font-bold uppercase tracking-widest text-slate-400">{children}</h2>
      {action}
    </div>
  );
}
