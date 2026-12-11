"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, Loader2, Rocket, ShieldCheck, Sparkles, Wand2 } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { DEMO_IDEAS, apiPost } from "@/lib/client";

interface Health {
  engine: { mode: string; label: string };
}

export default function NewProjectPage() {
  const router = useRouter();
  const [idea, setIdea] = useState("");
  const [name, setName] = useState("");
  const [audience, setAudience] = useState("");
  const [stack, setStack] = useState("");
  const [projectType, setProjectType] = useState("web-app");
  const [requirements, setRequirements] = useState("");
  const [autoStart, setAutoStart] = useState(true);
  const [requireApproval, setRequireApproval] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    fetch("/api/health", { cache: "no-store" }).then((r) => r.json()).then(setHealth).catch(() => {});
  }, []);

  const submit = async () => {
    if (idea.trim().length < 10) {
      setError("Describe your idea in at least 10 characters — one good sentence is enough.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiPost<{ project: { id: string }; run: { id: string } | null; workerDispatch?: { ok: boolean } | null }>("/api/projects", {
        idea: idea.trim(),
        name: name.trim() || undefined,
        audience: audience.trim() || undefined,
        stack: stack.trim() || undefined,
        projectType,
        requirements: requirements.trim() || undefined,
        requireApproval,
        autoStart,
      });
      if (res.run) router.push(`/projects/${res.project.id}?run=${res.run.id}${res.workerDispatch?.ok === false ? "&dispatchFailed=1" : ""}`);
      else router.push(`/projects/${res.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project");
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-slate-500/10 bg-[#07080d]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-5">
          <Link href="/dashboard" className="flex items-center gap-2 text-sm font-medium text-slate-400 transition hover:text-white">
            <ArrowLeft size={15} /> Dashboard
          </Link>
          <span className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-electric-500 to-violetx-500 text-sm">⚡</span>
            <span className="font-extrabold">DevForge AI</span>
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 py-10">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-extrabold tracking-tight">Start a project</h1>
          <p className="mt-2 text-sm text-slate-400">
            One honest paragraph is enough. The CEO agent will structure everything else.
          </p>
          {health && (
            <div className="mt-3">
              <Badge tone={health.engine.mode === "live-llm" ? "green" : "amber"}>
                <Sparkles size={11} /> {health.engine.label}
              </Badge>
            </div>
          )}
        </div>

        <div className="card p-6">
          <label className="label" htmlFor="idea">Your idea *</label>
          <textarea
            id="idea"
            className="input min-h-[140px] resize-y leading-relaxed"
            placeholder="e.g. Build a personal finance app where I can track income and expenses by category, set monthly budgets, and see a spending dashboard…"
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
          />

          <div className="mt-3">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Quick starters</div>
            <div className="flex flex-wrap gap-2">
              {DEMO_IDEAS.map((d) => (
                <button
                  key={d.label}
                  className="chip transition hover:border-electric-500/40 hover:text-electric-300"
                  onClick={() => {
                    setIdea(d.idea);
                    if (!name) setName(d.label.replace(/^[^A-Za-z]+/, "").trim());
                  }}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <button className="mt-5 flex items-center gap-1.5 text-xs font-semibold text-electric-400 hover:underline" onClick={() => setDetailsOpen(!detailsOpen)} type="button">
            <Wand2 size={13} /> {detailsOpen ? "Hide" : "Optional"} details (name, audience, stack, approval gate)
          </button>

          {detailsOpen && (
            <div className="mt-4 grid gap-4 border-t border-slate-500/10 pt-5 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="pname">Project name</label>
                <input id="pname" className="input" placeholder="Auto-generated if empty" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
              </div>
              <div>
                <label className="label" htmlFor="ptype">Project type</label>
                <select id="ptype" className="input" value={projectType} onChange={(e) => setProjectType(e.target.value)}>
                  <option value="web-app">Web application</option>
                  <option value="dashboard">Dashboard / analytics</option>
                  <option value="api">API service</option>
                  <option value="tool">Internal tool</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="aud">Target audience</label>
                <input id="aud" className="input" placeholder="e.g. freelancers tracking irregular income" value={audience} onChange={(e) => setAudience(e.target.value)} maxLength={500} />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="stack">Preferred stack (optional)</label>
                <input id="stack" className="input" placeholder="Leave empty to let the Architect decide (it will justify every choice)" value={stack} onChange={(e) => setStack(e.target.value)} maxLength={300} />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="req">Additional requirements</label>
                <textarea id="req" className="input min-h-[80px] resize-y" placeholder="e.g. must work offline, CSV export, dark mode…" value={requirements} onChange={(e) => setRequirements(e.target.value)} maxLength={4000} />
              </div>
            </div>
          )}

          <div className="mt-6 space-y-3 border-t border-slate-500/10 pt-5">
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#4f7cff]" checked={autoStart} onChange={(e) => setAutoStart(e.target.checked)} />
              <span>
                <span className="font-semibold">Start development immediately</span>
                <span className="block text-xs text-slate-500">The CEO takes over as soon as you submit; watch live in the workspace.</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#4f7cff]" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} />
              <span>
                <span className="flex items-center gap-1.5 font-semibold"><ShieldCheck size={13} /> Require my approval of the architecture</span>
                <span className="block text-xs text-slate-500">The pipeline pauses after the Architect stage until you approve — or request changes.</span>
              </span>
            </label>
          </div>

          {error && <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}

          <button onClick={submit} disabled={busy} className="btn-primary mt-6 w-full py-3.5 text-base" id="start-dev">
            {busy ? <Loader2 className="animate-spin" size={18} /> : <Rocket size={18} />}
            {busy ? "Handing over to the CEO…" : autoStart ? "Start development" : "Save project"}
          </button>
          <p className="mt-3 text-center text-[11px] text-slate-600">
            No sign-up, no quota — runs against the engine configured on this server.
          </p>
        </div>
      </main>
    </div>
  );
}
