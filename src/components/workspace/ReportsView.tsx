"use client";
import { useState } from "react";
import { FileSearch, FlaskConical, Palette, Rocket, ShieldCheck, UserCheck } from "lucide-react";
import { Badge, EmptyState, StatusDot } from "@/components/ui/primitives";
import type { RunState } from "@/lib/types";

type Section = "qa" | "security" | "architecture" | "design" | "devops" | "review";

export function ReportsView({ run, onOpenFiles }: { run: RunState | null; onOpenFiles: () => void }) {
  const [section, setSection] = useState<Section | null>(null);

  if (!run) {
    return <EmptyState icon={<FileSearch size={28} />} title="No reports yet" hint="Department reports (QA, Security, Architecture, Design, DevOps, CEO review) appear here as the run progresses." />;
  }

  const available: Record<Section, boolean> = {
    qa: !!run.artifacts.qa,
    security: !!run.artifacts.security,
    architecture: !!run.artifacts.architecture,
    design: !!run.artifacts.design,
    devops: !!run.artifacts.devops,
    review: !!run.artifacts.review,
  };

  const items: { id: Section; icon: React.ReactNode; label: string; hint: string }[] = [
    { id: "qa", icon: <FlaskConical size={15} />, label: "QA Report", hint: "Real executed checks" },
    { id: "security", icon: <ShieldCheck size={15} />, label: "Security Report", hint: "Static analysis findings" },
    { id: "architecture", icon: <Rocket size={15} />, label: "Architecture", hint: "Stack, API, data model" },
    { id: "design", icon: <Palette size={15} />, label: "UI/UX Spec", hint: "Design system & components" },
    { id: "devops", icon: <Rocket size={15} />, label: "DevOps Readiness", hint: "Deployment audit" },
    { id: "review", icon: <UserCheck size={15} />, label: "CEO Review", hint: "Delivery verdict" },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((it) => (
          <button
            key={it.id}
            onClick={() => setSection(section === it.id ? null : it.id)}
            disabled={!available[it.id]}
            className={`card card-hover p-4 text-left transition ${section === it.id ? "!border-electric-500/50" : ""} ${!available[it.id] ? "cursor-not-allowed opacity-45" : ""}`}
          >
            <div className="mb-1.5 flex items-center gap-2 font-bold">
              <span className="text-electric-400">{it.icon}</span> {it.label}
              {available[it.id] && <span className="dot dot-completed ml-auto" />}
            </div>
            <div className="text-[12px] text-slate-500">{available[it.id] ? it.hint : "Pending — department has not reported yet"}</div>
          </button>
        ))}
      </div>

      {section === "qa" && <QaReport run={run} onOpenFiles={onOpenFiles} />}
      {section === "security" && <SecurityReport run={run} />}
      {section === "architecture" && <ArchitectureReport run={run} />}
      {section === "design" && <DesignReport run={run} />}
      {section === "devops" && <DevOpsReport run={run} />}
      {section === "review" && <ReviewReport run={run} />}
    </div>
  );
}

// ── QA ──

function QaReport({ run, onOpenFiles }: { run: RunState; onOpenFiles: () => void }) {
  const qa = run.artifacts.qa!.payload as {
    verdict: string;
    checks: { name: string; type: string; passed: boolean; detail: string; durationMs?: number; failures?: { file: string; message: string }[] }[];
    tests: { passed: number; failed: number; total: number };
    failures: { file: string; message: string }[];
    notes: string[];
  };
  return (
    <div className="card p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-lg font-bold"><FlaskConical size={18} className="text-electric-400" /> QA Report</h3>
        <Badge tone={qa.verdict === "pass" ? "green" : "red"} className="text-sm">{qa.verdict === "pass" ? "VERDICT: PASS" : "VERDICT: FAIL"}</Badge>
      </div>

      <div className="mb-4 grid grid-cols-3 gap-3 text-center">
        <div className="rounded-xl border border-slate-500/10 bg-slate-500/5 p-3">
          <div className="text-xl font-extrabold text-emerald-300 tabular-nums">{qa.tests.passed}</div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">tests passed</div>
        </div>
        <div className="rounded-xl border border-slate-500/10 bg-slate-500/5 p-3">
          <div className="text-xl font-extrabold text-red-300 tabular-nums">{qa.tests.failed}</div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">failed</div>
        </div>
        <div className="rounded-xl border border-slate-500/10 bg-slate-500/5 p-3">
          <div className="text-xl font-extrabold text-slate-200 tabular-nums">{qa.checks.length}</div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">checks executed</div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-500/10">
        <table className="w-full text-left text-[13px]">
          <thead>
            <tr className="border-b border-slate-500/10 text-[10.5px] uppercase tracking-wider text-slate-500">
              <th className="px-3 py-2">Check</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">Detail</th><th className="px-3 py-2">Time</th>
            </tr>
          </thead>
          <tbody>
            {qa.checks.map((c, i) => (
              <tr key={i} className="border-b border-slate-500/10">
                <td className="px-3 py-2.5 font-medium text-slate-200">{c.name}</td>
                <td className="px-3 py-2.5"><Badge tone="neutral">{c.type}</Badge></td>
                <td className="px-3 py-2.5"><span className="flex items-center gap-1.5"><StatusDot status={c.passed ? "pass" : "fail"} /> {c.passed ? "passed" : "failed"}</span></td>
                <td className="max-w-md px-3 py-2.5 text-slate-400">{c.detail}</td>
                <td className="px-3 py-2.5 tabular-nums text-slate-500">{c.durationMs ? `${(c.durationMs / 1000).toFixed(1)}s` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {qa.failures.length > 0 && (
        <div className="mt-4 rounded-xl border border-red-500/25 bg-red-500/5 p-4">
          <div className="mb-2 text-xs font-bold uppercase tracking-wider text-red-300">Failure details (fed to the repair cycle)</div>
          <ul className="space-y-1.5 text-[12.5px] text-red-200/90">
            {qa.failures.map((f, i) => <li key={i}><code className="text-red-300">{f.file}</code> — {f.message.slice(0, 300)}</li>)}
          </ul>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-500/10 pt-3">
        <ul className="space-y-1 text-[11.5px] text-slate-500">
          {qa.notes.map((n, i) => <li key={i}>• {n}</li>)}
        </ul>
        <button className="btn-ghost !py-1.5 text-xs" onClick={onOpenFiles}>Inspect tested files →</button>
      </div>
    </div>
  );
}

// ── Security ──

function SecurityReport({ run }: { run: RunState }) {
  const sec = run.artifacts.security!.payload as {
    score: number;
    summary: string;
    findings: { id: string; rule: string; severity: string; file: string; line?: number; description: string; remediation: string }[];
    stats: { filesScanned: number; bySeverity: Record<string, number> };
  };
  const sevTone: Record<string, string> = { critical: "red", high: "red", medium: "amber", low: "blue", info: "neutral" };
  const issues = sec.findings.filter((f) => f.severity !== "info");
  return (
    <div className="card p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-lg font-bold"><ShieldCheck size={18} className="text-cyan-400" /> Security Report</h3>
        <div className="flex items-center gap-3">
          <span className={`text-2xl font-extrabold tabular-nums ${sec.score >= 90 ? "text-emerald-300" : sec.score >= 70 ? "text-amber-300" : "text-red-300"}`}>{sec.score}</span>
          <span className="text-xs text-slate-500">/100</span>
        </div>
      </div>
      <p className="mb-4 text-[13px] text-slate-400">{sec.summary}</p>

      <div className="mb-4 flex flex-wrap gap-2">
        {Object.entries(sec.stats.bySeverity).map(([sev, count]) => (
          <Badge key={sev} tone={sevTone[sev] ?? "neutral"}>{count} {sev}</Badge>
        ))}
        <Badge tone="neutral">{sec.stats.filesScanned} files scanned</Badge>
      </div>

      {issues.length === 0 ? (
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 text-sm text-emerald-200">
          ✓ No rule violations detected. Positive signals: {sec.findings.filter((f) => f.severity === "info").length} — see below.
        </div>
      ) : (
        <div className="space-y-2.5">
          {issues.map((f) => (
            <div key={f.id} className="rounded-xl border border-slate-500/15 bg-slate-500/10 p-3.5">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <Badge tone={sevTone[f.severity] ?? "neutral"} className="uppercase">{f.severity}</Badge>
                <code className="text-[11px] text-slate-500">{f.rule}</code>
                <code className="ml-auto text-[11.5px] text-slate-400">{f.file}{f.line ? `:${f.line}` : ""}</code>
              </div>
              <div className="text-[13px] font-medium text-slate-200">{f.description}</div>
              <div className="mt-1 text-[12px] text-slate-500">→ {f.remediation}</div>
            </div>
          ))}
        </div>
      )}

      {sec.findings.some((f) => f.severity === "info") && (
        <div className="mt-4 border-t border-slate-500/10 pt-3">
          <div className="mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-500">Positive signals</div>
          <ul className="space-y-1 text-[12.5px] text-slate-400">
            {sec.findings.filter((f) => f.severity === "info").map((f) => <li key={f.id}>✓ {f.description} <code className="text-[10.5px] text-slate-600">({f.file})</code></li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

// ── Architecture ──

function ArchitectureReport({ run }: { run: RunState }) {
  const arch = run.artifacts.architecture!.payload as {
    stack: Record<string, string>;
    apiSpec: { method: string; path: string; purpose: string }[];
    dataModel: { name: string; plural: string; fields: { name: string; label: string; type: string; required: boolean; enumValues?: string[] }[] }[];
    directoryStructure: string[];
    securityRequirements: string[];
    decisions: { decision: string; rationale: string }[];
  };
  const methodTone: Record<string, string> = { GET: "blue", POST: "green", PATCH: "amber", PUT: "amber", DELETE: "red" };
  return (
    <div className="space-y-4">
      <div className="card p-5">
        <h3 className="mb-4 flex items-center gap-2 text-lg font-bold">🏛️ Architecture</h3>
        <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(arch.stack).map(([k, v]) => (
            <div key={k} className="rounded-xl border border-slate-500/10 bg-slate-500/5 p-3">
              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">{k}</div>
              <div className="text-[12.5px] font-medium text-slate-200">{v}</div>
            </div>
          ))}
        </div>

        <div className="label">Decision log (AI decision transparency)</div>
        <ul className="mb-5 space-y-2">
          {arch.decisions.map((d, i) => (
            <li key={i} className="rounded-xl border border-violetx-500/15 bg-violetx-500/5 p-3 text-[13px]">
              <strong className="text-violetx-300">{d.decision}</strong>
              <span className="block text-slate-400">{d.rationale}</span>
            </li>
          ))}
        </ul>

        <div className="label">API specification</div>
        <div className="mb-5 overflow-x-auto rounded-xl border border-slate-500/10">
          <table className="w-full text-left text-[12.5px]">
            <tbody>
              {arch.apiSpec.map((e, i) => (
                <tr key={i} className="border-b border-slate-500/10 last:border-0">
                  <td className="w-20 px-3 py-2"><Badge tone={methodTone[e.method] ?? "neutral"}>{e.method}</Badge></td>
                  <td className="px-3 py-2 font-mono text-slate-300">{e.path}</td>
                  <td className="px-3 py-2 text-slate-500">{e.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <div className="label">Data model</div>
            {arch.dataModel.map((e) => (
              <div key={e.name} className="mb-3 rounded-xl border border-slate-500/10 p-3">
                <div className="mb-1.5 font-mono text-[12.5px] font-bold text-electric-300">{e.name} <span className="text-slate-600">(/api/{e.plural})</span></div>
                <ul className="space-y-0.5 text-[12px] text-slate-400">
                  {e.fields.map((fl) => (
                    <li key={fl.name} className="flex flex-wrap items-center gap-1.5">
                      <code>{fl.name}</code>
                      <span className="text-slate-600">: {fl.type}{fl.enumValues ? ` (${fl.enumValues.slice(0, 4).join("|")}${fl.enumValues.length > 4 ? "…" : ""})` : ""}</span>
                      {fl.required && <Badge tone="blue">required</Badge>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div>
            <div className="label">Directory structure</div>
            <pre className="code-view mb-4 rounded-xl border border-slate-500/10 bg-black/25 p-3 text-[11.5px] text-slate-400">{arch.directoryStructure.join("\n")}</pre>
            <div className="label">Security requirements</div>
            <ul className="space-y-1 text-[12.5px] text-slate-400">
              {arch.securityRequirements.map((r, i) => <li key={i}>🛡 {r}</li>)}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Design ──

function DesignReport({ run }: { run: RunState }) {
  const d = run.artifacts.design!.payload as {
    designSystem: { palette: string[]; typography: string; spacing: string; radius: string; style: string };
    pages: { name: string; route: string; purpose: string }[];
    components: { name: string; role: string; states: string[] }[];
    accessibility: string[];
    responsiveness: string;
  };
  return (
    <div className="card p-5">
      <h3 className="mb-4 flex items-center gap-2 text-lg font-bold"><Palette size={18} className="text-violetx-400" /> UI/UX Specification</h3>
      <div className="mb-4 flex flex-wrap gap-2">
        {d.designSystem.palette.map((c) => (
          <span key={c} className="chip">{c.startsWith("#") ? <span className="inline-block h-3 w-3 rounded-full" style={{ background: c }} /> : null} {c}</span>
        ))}
      </div>
      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-500/10 bg-slate-500/5 p-3 text-[12.5px]"><span className="label !mb-0.5">Typography</span>{d.designSystem.typography}</div>
        <div className="rounded-xl border border-slate-500/10 bg-slate-500/5 p-3 text-[12.5px]"><span className="label !mb-0.5">Spacing & radius</span>{d.designSystem.spacing} · {d.designSystem.radius}</div>
      </div>
      <p className="mb-5 text-[13px] italic text-slate-400">“{d.designSystem.style}”</p>

      <div className="label">Pages</div>
      <ul className="mb-5 space-y-1.5">
        {d.pages.map((p) => (
          <li key={p.route} className="flex flex-wrap items-center gap-2 text-[13px]">
            <Badge tone="violet">{p.route}</Badge> <strong className="text-slate-200">{p.name}</strong>
            <span className="text-slate-500">— {p.purpose}</span>
          </li>
        ))}
      </ul>

      <div className="label">Components</div>
      <div className="mb-5 grid gap-2.5 sm:grid-cols-2">
        {d.components.map((c) => (
          <div key={c.name} className="rounded-xl border border-slate-500/10 p-3">
            <div className="mb-0.5 text-[13px] font-bold text-slate-200">{c.name}</div>
            <div className="mb-1.5 text-[12px] text-slate-400">{c.role}</div>
            <div className="flex flex-wrap gap-1">{c.states.map((s) => <span key={s} className="chip !text-[10px]">{s}</span>)}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div>
          <div className="label">Accessibility</div>
          <ul className="space-y-1 text-[12.5px] text-slate-400">{d.accessibility.map((a, i) => <li key={i}>♿ {a}</li>)}</ul>
        </div>
        <div>
          <div className="label">Responsiveness</div>
          <p className="text-[12.5px] text-slate-400">{d.responsiveness}</p>
        </div>
      </div>
    </div>
  );
}

// ── DevOps ──

function DevOpsReport({ run }: { run: RunState }) {
  const dev = run.artifacts.devops!.payload as {
    readiness: { item: string; ok: boolean; note: string }[];
    envVars: { name: string; required: boolean; description: string }[];
    deployment: { platform: string; instructions: string[] };
    runbook: string[];
  };
  return (
    <div className="card p-5">
      <h3 className="mb-4 flex items-center gap-2 text-lg font-bold">🚀 DevOps Readiness</h3>
      <div className="mb-5 grid gap-5 lg:grid-cols-2">
        <div>
          <div className="label">Readiness checks</div>
          <ul className="space-y-1.5">
            {dev.readiness.map((r, i) => (
              <li key={i} className="flex items-start gap-2 text-[13px]">
                <StatusDot status={r.ok ? "completed" : "failed"} />
                <span className={r.ok ? "text-slate-300" : "text-red-300"}>{r.item}</span>
                <span className="ml-auto text-[11px] text-slate-600">{r.note}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="label">Environment variables (parsed from generated .env.example)</div>
          {dev.envVars.length === 0 ? (
            <p className="text-[12.5px] text-slate-500">None required — the app runs with sensible defaults.</p>
          ) : (
            <ul className="space-y-1.5">
              {dev.envVars.map((v) => (
                <li key={v.name} className="text-[12.5px]"><code className="text-electric-300">{v.name}</code> <span className="text-slate-500">— {v.description}{v.required ? " (required)" : ""}</span></li>
              ))}
            </ul>
          )}
          <div className="label mt-4">Deployment</div>
          <p className="mb-2 text-[12.5px] text-slate-400">{dev.deployment.platform}</p>
          <ol className="list-decimal space-y-1 pl-5 text-[12.5px] text-slate-400">
            {dev.deployment.instructions.map((s, i) => <li key={i}>{s}</li>)}
          </ol>
        </div>
      </div>
      <div className="label">Runbook</div>
      <ul className="space-y-1 text-[12.5px] text-slate-400">
        {dev.runbook.map((r, i) => <li key={i}>• {r}</li>)}
      </ul>
      <p className="mt-4 border-t border-slate-500/10 pt-3 text-[11.5px] text-slate-500">
        Honest note: DevForge prepares deployment assets and instructions. Nothing here claims an application was deployed — publishing is always an explicit user action.
      </p>
    </div>
  );
}

// ── CEO Review ──

function ReviewReport({ run }: { run: RunState }) {
  const r = run.artifacts.review!.payload as {
    deliverables: string[];
    qualityAssessment: string;
    recommendations: string[];
    verdict: string;
    verdictReason: string;
  };
  return (
    <div className="card p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-lg font-bold">🧭 CEO Delivery Review</h3>
        <Badge tone={r.verdict === "pass" ? "green" : "red"} className="text-sm">VERDICT: {r.verdict.toUpperCase()}</Badge>
      </div>
      <p className="mb-4 rounded-xl border border-slate-500/15 bg-slate-500/5 p-3.5 text-[13px] leading-relaxed text-slate-300">{r.qualityAssessment}</p>
      <div className="label">Verdict reason (grounded in real results)</div>
      <p className="mb-4 text-[13px] text-slate-400">{r.verdictReason}</p>
      <div className="label">Deliverables</div>
      <ul className="mb-4 space-y-1 text-[13px] text-slate-300">
        {r.deliverables.map((d, i) => <li key={i}>📦 {d}</li>)}
      </ul>
      <div className="label">Recommendations</div>
      <ul className="space-y-1 text-[13px] text-slate-400">
        {r.recommendations.map((rec, i) => <li key={i}>→ {rec}</li>)}
      </ul>
    </div>
  );
}
