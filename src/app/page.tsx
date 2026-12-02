"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowRight, Bot, Boxes, BrainCircuit, CheckCircle2, ClipboardCheck, Code2, Cpu,
  FileArchive, GitBranch, Github, LineChart, Loader2, Radar, Rocket, ScanEye,
  ShieldCheck, Sparkles, Terminal, Workflow, Zap,
} from "lucide-react";
import { PipelineSchematic } from "@/components/landing/PipelineSchematic";
import { AGENT_REGISTRY } from "@/lib/types";
import { DEMO_IDEAS, apiPost } from "@/lib/client";
import { Badge } from "@/components/ui/primitives";

interface Health {
  status: string;
  engine: { mode: string; label: string };
  integrations: { github: string };
}

export default function LandingPage() {
  const router = useRouter();
  const [health, setHealth] = useState<Health | null>(null);
  const [demoStarting, setDemoStarting] = useState(false);

  useEffect(() => {
    fetch("/api/health", { cache: "no-store" })
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  const startDemo = async () => {
    setDemoStarting(true);
    try {
      const res = await apiPost<{ project: { id: string }; run: { id: string } }>("/api/projects", {
        idea: DEMO_IDEAS[0].idea,
        name: "FinFlow (demo)",
        projectType: "web-app",
        autoStart: true,
      });
      router.push(`/projects/${res.project.id}?run=${res.run.id}`);
    } catch {
      setDemoStarting(false);
    }
  };

  return (
    <div className="min-h-screen">
      {/* ── Nav ── */}
      <header className="sticky top-0 z-40 border-b border-slate-500/10 bg-[#07080d]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-electric-500 to-violetx-500 text-lg shadow-glow">⚡</span>
            <span className="text-lg font-extrabold tracking-tight">
              DevForge <span className="bg-gradient-to-r from-electric-400 to-violetx-400 bg-clip-text text-transparent">AI</span>
            </span>
          </Link>
          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-400 md:flex">
            <a href="#departments" className="transition hover:text-white">Departments</a>
            <a href="#how" className="transition hover:text-white">How it works</a>
            <a href="#capabilities" className="transition hover:text-white">Capabilities</a>
          </nav>
          <div className="flex items-center gap-3">
            {health && (
              <Badge tone={health.engine.mode === "live-llm" ? "green" : "amber"} className="hidden sm:inline-flex">
                <span className="dot mr-1" style={{ background: health.engine.mode === "live-llm" ? "var(--positive)" : "var(--warning)" }} />
                {health.engine.mode === "live-llm" ? "Live LLM engine" : "Deterministic engine"}
              </Badge>
            )}
            <Link href="/dashboard" className="btn-primary !px-4 !py-2 text-sm">
              Open Dashboard <ArrowRight size={15} />
            </Link>
          </div>
        </div>
      </header>

      {/* ── Hero ── */}
      <section className="relative mx-auto max-w-7xl px-5 pb-14 pt-16 md:pt-24">
        <div className="pointer-events-none absolute inset-0 bg-grid-faint [background-size:44px_44px] [mask-image:radial-gradient(70%_60%_at_50%_35%,black,transparent)]" />
        <div className="relative mx-auto max-w-4xl text-center">
          <div className="fade-up mb-5 inline-flex items-center gap-2 rounded-full border border-violetx-500/30 bg-violetx-500/10 px-4 py-1.5 text-xs font-semibold text-violetx-300">
            <Sparkles size={13} /> A2 · “The Full-Stack AI Firm” — Homingo Hack Days
          </div>
          <h1 className="fade-up delay-1 text-4xl font-extrabold leading-[1.08] tracking-tight md:text-6xl">
            Describe your idea.
            <br />
            <span className="bg-gradient-to-r from-electric-400 via-electric-300 to-violetx-400 bg-clip-text text-transparent">
              Our AI company builds it.
            </span>
          </h1>
          <p className="fade-up delay-2 mx-auto mt-6 max-w-2xl text-base leading-relaxed text-slate-400 md:text-lg">
            DevForge AI is an autonomous software development firm. Nine specialized AI agents — led by an AI CEO —
            research your idea, architect the system, design the UI, <strong className="text-slate-200">write real, runnable code</strong>,
            execute real tests, scan for security issues and hand you a packaged project.
          </p>
          <div className="fade-up delay-3 mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <button onClick={startDemo} disabled={demoStarting} className="btn-primary px-6 py-3 text-base" id="demo-cta">
              {demoStarting ? <Loader2 className="animate-spin" size={18} /> : <Zap size={18} />}
              {demoStarting ? "Starting real build…" : "Run the live demo build"}
            </button>
            <Link href="/dashboard" className="btn-ghost px-6 py-3 text-base">
              Open the dashboard <ArrowRight size={16} />
            </Link>
          </div>
          <p className="fade-up delay-4 mt-4 text-xs text-slate-500">
            The demo runs a genuine end-to-end execution on the finance idea — watch every agent work in the Project Workspace.
          </p>
        </div>

        <div className="fade-up delay-3 relative mx-auto mt-14 max-w-5xl">
          <PipelineSchematic />
        </div>
      </section>

      {/* ── Departments ── */}
      <section id="departments" className="mx-auto max-w-7xl scroll-mt-20 px-5 py-16">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-extrabold tracking-tight">Meet the company</h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm text-slate-400">
            Every department has a distinct role, inputs, outputs and execution status — coordinated by a real graph-based
            orchestration engine with task delegation, dependencies and repair loops.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {AGENT_REGISTRY.map((agent) => (
            <div key={agent.id} className="card card-hover p-5">
              <div className="mb-3 flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-xl border border-slate-500/15 bg-slate-500/5 text-xl">{agent.emoji}</span>
                <div>
                  <div className="font-bold">{agent.name}</div>
                  <div className="text-xs text-slate-500">{agent.department}</div>
                </div>
              </div>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-electric-400">{agent.title}</div>
              <ul className="space-y-1.5">
                {agent.responsibilities.map((r) => (
                  <li key={r} className="flex items-start gap-2 text-[13px] text-slate-400">
                    <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-slate-600" /> {r}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* ── How it works ── */}
      <section id="how" className="mx-auto max-w-7xl scroll-mt-20 px-5 py-16">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-extrabold tracking-tight">From idea to delivered project</h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm text-slate-400">A transparent, auditable pipeline — every stage emits events you can watch live.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-5">
          {[
            { icon: <BrainCircuit size={20} />, title: "1 · CEO intake", text: "The AI CEO analyses your idea, sets objectives and produces a structured project plan.", tone: "text-violetx-400" },
            { icon: <Workflow size={20} />, title: "2 · Plan & design", text: "PM schedules tasks; Research, Architect and Designer produce requirements, system design and UI spec.", tone: "text-electric-400" },
            { icon: <Code2 size={20} />, title: "3 · Real generation", text: "The Developer agent writes actual source files: backend API, frontend, tests, docs and config.", tone: "text-emerald-400" },
            { icon: <ClipboardCheck size={20} />, title: "4 · Verified", text: "QA executes real syntax checks, unit tests and a live boot + CRUD check. Security runs a static scan. Failures trigger autonomous repair.", tone: "text-amber-400" },
            { icon: <FileArchive size={20} />, title: "5 · Delivered", text: "CEO reviews the evidence, DevOps packages everything — download the ZIP or publish to GitHub.", tone: "text-cyan-400" },
          ].map((step) => (
            <div key={step.title} className="card card-hover p-5">
              <div className={`mb-3 ${step.tone}`}>{step.icon}</div>
              <div className="mb-1.5 font-bold">{step.title}</div>
              <p className="text-[13px] leading-relaxed text-slate-400">{step.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── What you get ── */}
      <section className="mx-auto max-w-7xl px-5 py-16">
        <div className="grid items-center gap-10 lg:grid-cols-2">
          <div>
            <h2 className="text-3xl font-extrabold tracking-tight">Not snippets in a chat.<br />A real project archive.</h2>
            <p className="mt-4 text-sm leading-relaxed text-slate-400">
              Every build produces a complete, runnable software project with a proper directory structure, package
              configuration, environment template, documentation and a test suite that <em>actually gets executed</em> —
              syntax checks, unit tests and a live server boot with a CRUD round-trip, all in isolated child processes
              with timeouts.
            </p>
            <ul className="mt-6 space-y-3">
              {[
                { icon: <Terminal size={15} />, text: "Zero-dependency Node.js backend + schema-driven web UI — runs anywhere with Node ≥ 18" },
                { icon: <ScanEye size={15} />, text: "Static security scan: secrets, eval, XSS sinks, traversal, weak randomness — severity-scored" },
                { icon: <GitBranch size={15} />, text: "GitHub publishing (when configured) or one-click ZIP download" },
                { icon: <ShieldCheck size={15} />, text: "Honest reports: QA never claims a pass it didn't execute; verdicts are computed from real results" },
              ].map((item) => (
                <li key={item.text} className="flex items-start gap-3 text-sm text-slate-300">
                  <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-slate-500/15 bg-slate-500/5 text-electric-400">{item.icon}</span>
                  {item.text}
                </li>
              ))}
            </ul>
          </div>
          <div className="card overflow-hidden">
            <div className="flex items-center gap-2 border-b border-slate-500/10 px-4 py-3">
              <span className="dot" style={{ background: "#f87171" }} />
              <span className="dot" style={{ background: "#fbbf24" }} />
              <span className="dot" style={{ background: "#34d399" }} />
              <span className="ml-2 text-xs text-slate-500">generated project — real file tree</span>
            </div>
            <pre className="code-view overflow-x-auto p-5 text-slate-300">
{`finflow/
├── package.json          # start · test scripts
├── .env.example          # PORT, DATA_DIR
├── Dockerfile
├── README.md             # quick start + API docs
├── server/
│   ├── index.js          # HTTP entry (API + static)
│   ├── api.js            # REST router, 1MB body cap
│   ├── store.js          # atomic JSON persistence
│   ├── validate.js       # schema-driven whitelist
│   ├── stats.js          # dashboard aggregation
│   └── schema.js         # generated data model
├── web/
│   ├── index.html        # SPA shell
│   ├── app.css           # design system
│   └── app.js            # DOM-API-only controller
├── tests/                # node:test — REAL executions
│   ├── schema.test.js
│   ├── validate.test.js
│   ├── store.test.js
│   ├── stats.test.js
│   └── api.test.js
└── docs/
    ├── architecture.md
    └── api.md`}
            </pre>
          </div>
        </div>
      </section>

      {/* ── Capabilities ── */}
      <section id="capabilities" className="mx-auto max-w-7xl scroll-mt-20 px-5 py-16">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-extrabold tracking-tight">Technical capabilities</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            { icon: <Workflow size={18} />, title: "Graph orchestration engine", text: "Dependency-resolved workflow graph with conditional edges, retry limits, per-stage timeouts, pause/resume/cancel and a persistent append-only event log streamed over SSE." },
            { icon: <Bot size={18} />, title: "Structured agent hand-offs", text: "Agents communicate through schema-validated JSON artifacts — the plan feeds the architect, the architecture feeds the designer, the design feeds code generation." },
            { icon: <Radar size={18} />, title: "Real verification", text: "node --check on every file, node --test suites, live server boot with health + CRUD smoke — executed in sandboxed child processes, never faked." },
            { icon: <Zap size={18} />, title: "Autonomous repair loop", text: "QA failures (with real error output and source files) go back to the Developer agent for targeted patches, then QA re-runs — bounded by a configurable cycle budget." },
            { icon: <Cpu size={18} />, title: "Pluggable LLM layer", text: "Bring your own key (OpenAI, Groq, Anthropic, Gemini, OpenRouter, local models). Without a key, the built-in deterministic engine does real work — clearly labelled, never impersonating an LLM." },
            { icon: <LineChart size={18} />, title: "Execution analytics", text: "Per-stage durations, LLM call/token accounting, debug cycles, task completion and quality-gate outcomes tracked for every run." },
          ].map((cap) => (
            <div key={cap.title} className="card card-hover p-5">
              <div className="mb-3 flex items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-xl border border-electric-500/25 bg-electric-500/10 text-electric-400">{cap.icon}</span>
                <span className="font-bold">{cap.title}</span>
              </div>
              <p className="text-[13px] leading-relaxed text-slate-400">{cap.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="mx-auto max-w-7xl px-5 py-20">
        <div className="card relative overflow-hidden px-8 py-14 text-center">
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-electric-500/10 via-transparent to-violetx-500/10" />
          <div className="relative">
            <Boxes className="mx-auto mb-4 text-electric-400" size={34} />
            <h2 className="text-3xl font-extrabold tracking-tight">Your AI company is standing by</h2>
            <p className="mx-auto mt-3 max-w-xl text-sm text-slate-400">
              Describe an idea, watch nine departments collaborate in real time, and walk away with a tested, documented,
              downloadable project.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link href="/new" className="btn-primary px-6 py-3 text-base">
                <Rocket size={17} /> Start a project
              </Link>
              <a href="https://github.com" target="_blank" rel="noreferrer" className="btn-ghost px-6 py-3 text-base">
                <Github size={16} /> GitHub integration built in
              </a>
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-500/10 py-8 text-center text-xs text-slate-600">
        DevForge AI · Built for Homingo Hack Days — A2 “The Full-Stack AI Firm” · Real agents, real code, real tests.
      </footer>
    </div>
  );
}
