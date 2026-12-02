"use client";
import { useCallback, useEffect, useState } from "react";
import { Download, FileCode2, FileText, Folder, Loader2, RefreshCw } from "lucide-react";
import { Badge, EmptyState, Spinner } from "@/components/ui/primitives";
import { apiGet, fmtBytes } from "@/lib/client";
import type { RunState } from "@/lib/types";

interface FileEntry { path: string; bytes: number; area: "generated" | "artifact" }

export function FilesExplorer({ projectId, run }: { projectId: string; run: RunState | null }) {
  const [files, setFiles] = useState<FileEntry[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [content, setContent] = useState<{ content: string | null; binary: boolean; bytes: number } | null>(null);
  const [loadingContent, setLoadingContent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadFiles = useCallback(async () => {
    try {
      const data = await apiGet<{ files: FileEntry[] }>(`/api/projects/${projectId}/files`);
      setFiles(data.files);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load files");
      setFiles([]);
    }
  }, [projectId]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  // Refresh when the develop stage completes or the run finishes.
  const developDone = run?.artifacts.develop ? "yes" : "no";
  useEffect(() => {
    void loadFiles();
  }, [developDone, run?.status, loadFiles]);

  const openFile = async (path: string) => {
    setSelected(path);
    setContent(null);
    setLoadingContent(true);
    try {
      const data = await apiGet<{ content: string | null; binary: boolean; bytes: number }>(
        `/api/projects/${projectId}/files/${path.split("/").map(encodeURIComponent).join("/")}`
      );
      setContent(data);
    } catch (err) {
      setContent({ content: `// Could not load: ${err instanceof Error ? err.message : "error"}`, binary: false, bytes: 0 });
    } finally {
      setLoadingContent(false);
    }
  };

  const hasGenerated = (files ?? []).some((f) => f.area === "generated");

  if (files !== null && !hasGenerated) {
    return (
      <EmptyState
        icon={<FileCode2 size={28} />}
        title="No generated files yet"
        hint={run ? "Files materialize during the Development stage of a run. Reports and architecture documents appear as departments finish." : "Start a build to generate a real project."}
      />
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      {/* Tree */}
      <div className="card max-h-[70vh] overflow-y-auto p-3">
        <div className="mb-2 flex items-center justify-between px-2">
          <span className="text-[11px] font-bold uppercase tracking-widest text-slate-500">Project files</span>
          <button className="text-slate-500 transition hover:text-white" onClick={loadFiles} aria-label="Refresh file list">
            <RefreshCw size={13} />
          </button>
        </div>
        {files === null ? (
          <div className="flex justify-center py-8"><Spinner className="text-slate-600" /></div>
        ) : (
          <ul className="space-y-0.5">
            {files.map((f) => {
              const depth = f.path.split("/").length - 1;
              const isZip = f.path.endsWith(".zip");
              return (
                <li key={f.area + f.path}>
                  <button
                    onClick={() => (isZip ? undefined : openFile(f.path))}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] transition ${
                      selected === f.path ? "bg-electric-500/15 text-electric-200" : "text-slate-400 hover:bg-slate-500/10 hover:text-slate-200"
                    } ${isZip ? "cursor-default" : ""}`}
                    style={{ paddingLeft: 8 + depth * 14 }}
                    title={f.path}
                  >
                    {isZip ? <Download size={13} className="shrink-0 text-cyan-400" /> : depth === 0 && f.path.includes("/") ? <Folder size={13} className="shrink-0 text-slate-600" /> : <FileText size={13} className="shrink-0 text-slate-600" />}
                    <span className="truncate font-mono">{f.path.split("/").pop()}</span>
                    <span className="ml-auto shrink-0 text-[10px] tabular-nums text-slate-600">{fmtBytes(f.bytes)}</span>
                  </button>
                  {isZip && (
                    <a className="mx-2 mb-1 block text-[10.5px] text-cyan-400 underline" href={`/api/projects/${projectId}/download`}>
                      Download archive
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {error && <p className="mt-2 px-2 text-[11px] text-red-400">{error}</p>}
      </div>

      {/* Viewer */}
      <div className="card flex max-h-[70vh] min-h-[300px] flex-col overflow-hidden">
        {selected && (
          <div className="flex items-center justify-between gap-3 border-b border-slate-500/10 px-4 py-2.5">
            <span className="truncate font-mono text-xs text-slate-300">{selected}</span>
            {content && <Badge tone="neutral">{fmtBytes(content.bytes)}</Badge>}
          </div>
        )}
        <div className="flex-1 overflow-auto">
          {!selected && (
            <div className="grid h-full place-items-center p-8 text-center text-sm text-slate-500">
              Select a file to inspect the generated source.
            </div>
          )}
          {loadingContent && selected && (
            <div className="grid h-full place-items-center"><Loader2 className="animate-spin text-slate-600" /></div>
          )}
          {content && !loadingContent && (
            content.binary || content.content === null ? (
              <div className="grid h-full place-items-center p-8 text-sm text-slate-500">Binary file — not previewable inline.</div>
            ) : (
              <pre className="code-view p-4 text-slate-300">
                {content.content.split("\n").map((line, i) => (
                  <div key={i} className="flex">
                    <span className="mr-4 w-10 shrink-0 select-none text-right text-slate-700">{i + 1}</span>
                    <span className="whitespace-pre-wrap break-all">{line}</span>
                  </div>
                ))}
              </pre>
            )
          )}
        </div>
      </div>
    </div>
  );
}
