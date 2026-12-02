"use client";
import { useState } from "react";
import { Copy, Download, Github, Loader2, Package, Terminal } from "lucide-react";
import { Badge, EmptyState, Spinner } from "@/components/ui/primitives";
import { apiPost, fmtBytes } from "@/lib/client";
import type { RunState } from "@/lib/types";

export function Deliverables({ projectId, run, githubAvailable }: { projectId: string; run: RunState | null; githubAvailable: boolean | null }) {
  const [repoName, setRepoName] = useState("");
  const [isPrivate, setIsPrivate] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<{ ok: boolean; message: string; repoUrl?: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const develop = run?.artifacts.develop?.payload as { files?: { path: string }[]; totalBytes?: number; appName?: string; slug?: string } | undefined;
  const review = run?.artifacts.review?.payload as { deliverables?: string[]; verdict?: string; verdictReason?: string } | undefined;
  const delivered = run?.artifacts.deliver?.payload as { zip?: string; zipBytes?: number; fileCount?: number } | undefined;

  if (!run || (!develop && !review)) {
    return <EmptyState icon={<Package size={28} />} title="Nothing delivered yet" hint="When the pipeline completes, the packaged project, documentation and publishing options appear here." />;
  }

  const doPublish = async () => {
    setPublishing(true);
    setPublishResult(null);
    try {
      const res = await apiPost<{ ok: boolean; message: string; repoUrl?: string }>(`/api/projects/${projectId}/publish`, {
        repoName: repoName.trim() || develop?.slug || "devforge-project",
        isPrivate,
      });
      setPublishResult(res);
    } catch (err) {
      setPublishResult({ ok: false, message: err instanceof Error ? err.message : "Publish failed" });
    } finally {
      setPublishing(false);
    }
  };

  const copyRunCommands = async () => {
    try {
      await navigator.clipboard.writeText("node server/index.js\nnpm test");
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="space-y-5">
      {/* Verdict */}
      {review && (
        <div className={`card p-5 ${review.verdict === "pass" ? "border-emerald-500/25" : "border-red-500/25"}`}>
          <div className="mb-2 flex items-center gap-2.5">
            <Badge tone={review.verdict === "pass" ? "green" : "red"} className="text-sm">CEO VERDICT: {review.verdict?.toUpperCase()}</Badge>
            <span className="text-[12px] text-slate-500">{review.verdictReason}</span>
          </div>
          {review.deliverables && (
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {review.deliverables.map((d, i) => (
                <li key={i} className="flex items-start gap-2 text-[13px] text-slate-300">
                  <span className="mt-0.5 text-emerald-400">✓</span> {d}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {/* ZIP */}
        <div className="card p-5">
          <h3 className="mb-3 flex items-center gap-2 font-bold"><Download size={16} className="text-cyan-400" /> Project archive</h3>
          <div className="mb-4 grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl border border-slate-500/10 bg-slate-500/5 p-3">
              <div className="text-lg font-extrabold tabular-nums">{delivered?.fileCount ?? develop?.files?.length ?? "—"}</div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">files</div>
            </div>
            <div className="rounded-xl border border-slate-500/10 bg-slate-500/5 p-3">
              <div className="text-lg font-extrabold tabular-nums">{fmtBytes(delivered?.zipBytes ?? develop?.totalBytes)}</div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">size</div>
            </div>
            <div className="rounded-xl border border-slate-500/10 bg-slate-500/5 p-3">
              <div className="text-lg font-extrabold">
                {develop?.files ? new Set(develop.files.map((f) => f.path.split("/")[0])).size : "—"}
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">top dirs</div>
            </div>
          </div>
          <a className="btn-primary w-full" href={`/api/projects/${projectId}/download`} id="download-zip">
            <Download size={15} /> Download ZIP
          </a>
          <p className="mt-2 text-[11px] text-slate-500">
            {delivered ? "Packaged by the deliver stage." : "Will be packaged on demand if the run hasn't reached delivery yet."} Contains source, tests, docs, Dockerfile and .env.example.
          </p>
        </div>

        {/* GitHub */}
        <div className="card p-5">
          <h3 className="mb-3 flex items-center gap-2 font-bold"><Github size={16} className="text-slate-300" /> Publish to GitHub</h3>
          {githubAvailable === null ? (
            <div className="flex justify-center py-6"><Spinner className="text-slate-600" /></div>
          ) : githubAvailable ? (
            <>
              <div className="mb-3">
                <label className="label" htmlFor="repo">Repository name</label>
                <input id="repo" className="input font-mono" value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder={develop?.slug || "devforge-project"} maxLength={100} />
              </div>
              <label className="mb-4 flex cursor-pointer items-center gap-2 text-[13px] text-slate-300">
                <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} className="h-4 w-4 accent-[#4f7cff]" />
                Private repository
              </label>
              <button className="btn-primary w-full" onClick={doPublish} disabled={publishing}>
                {publishing ? <Loader2 className="animate-spin" size={15} /> : <Github size={15} />}
                {publishing ? "Creating repo & committing files…" : "Create repository & publish"}
              </button>
              {publishResult && (
                <div className={`mt-3 rounded-xl border p-3 text-[12.5px] ${publishResult.ok ? "border-emerald-500/30 bg-emerald-500/8 text-emerald-200" : "border-amber-500/30 bg-amber-500/8 text-amber-200"}`}>
                  {publishResult.message}
                  {publishResult.repoUrl && (
                    <a className="mt-1 block truncate font-mono text-[11.5px] underline" href={publishResult.repoUrl} target="_blank" rel="noreferrer">
                      {publishResult.repoUrl}
                    </a>
                  )}
                </div>
              )}
              <p className="mt-2 text-[11px] text-slate-500">Uses a server-side GITHUB_TOKEN (never exposed to the browser). Your approval was just given by clicking publish.</p>
            </>
          ) : (
            <div className="rounded-xl border border-slate-500/15 bg-slate-500/5 p-4 text-[13px] leading-relaxed text-slate-400">
              <strong className="text-slate-200">Not configured on this server.</strong> GitHub publishing needs a server-side{" "}
              <code className="text-electric-300">GITHUB_TOKEN</code> (OAuth is the production path; a fine-grained PAT works for demos).
              Meanwhile the ZIP download contains everything — create a repo and push it, the README is ready.
            </div>
          )}
        </div>
      </div>

      {/* Run locally */}
      <div className="card p-5">
        <h3 className="mb-3 flex items-center gap-2 font-bold"><Terminal size={16} className="text-emerald-400" /> Run the generated project locally</h3>
        <pre className="code-view mb-3 overflow-x-auto rounded-xl border border-slate-500/15 bg-black/30 p-4 text-[12.5px] text-slate-300">
{`unzip <downloaded-archive>.zip && cd <project>
npm test                 # run the generated test suite
node server/index.js     # → http://localhost:3000`}
        </pre>
        <button className="btn-ghost !py-1.5 text-xs" onClick={copyRunCommands}>
          <Copy size={13} /> {copied ? "Copied!" : "Copy commands"}
        </button>
        <p className="mt-3 text-[11.5px] text-slate-500">
          Requires Node.js ≥ 18. The generated app has zero runtime dependencies — no <code>npm install</code> needed.
        </p>
      </div>
    </div>
  );
}
