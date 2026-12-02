// ─────────────────────────────────────────────────────────────
// DevForge AI — generated project files repository
//
// Metadata lives in Postgres (project_files / project_artifacts);
// BYTES live in the private Supabase Storage bucket `devforge`:
//   projects/<projectId>/files/<rel path>      generated sources
//   projects/<projectId>/artifacts/<name>.zip  delivery packages
//
// SERVER-SIDE ONLY. All relative paths are validated (safeRelPath)
// before becoming Storage keys — traversal sequences are rejected.
// ─────────────────────────────────────────────────────────────
import { getSupabase, SUPABASE_BUCKET } from "./supabase";
import { artifactStoragePath, generatedStoragePath, safeRelPath } from "./store";
import type { GeneratedFile, GeneratedFileContent } from "./types";
import type { FileKind } from "./generator";

export interface SaveFileInput {
  path: string;
  content: string;
  kind: FileKind;
}

const MAX_INLINE_BYTES = 2 * 1024 * 1024; // generated files are small; refuse anything huge

async function uploadObject(storagePath: string, data: Uint8Array | Buffer, contentType = "application/octet-stream") {
  const sb = getSupabase();
  const { error } = await sb.storage
    .from(SUPABASE_BUCKET)
    .upload(storagePath, data, { contentType, upsert: true });
  if (error) throw new Error(`Supabase storage upload (${storagePath}): ${error.message}`);
}

async function downloadObject(storagePath: string): Promise<Uint8Array | null> {
  const sb = getSupabase();
  const { data, error } = await sb.storage.from(SUPABASE_BUCKET).download(storagePath);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

// ── Generated files ──────────────────────────────────────────

/** Persist the generated project: Storage bytes + Postgres metadata (atomic enough for our flow). */
export async function saveGeneratedFiles(projectId: string, runId: string, files: SaveFileInput[]): Promise<void> {
  for (const f of files) {
    if (!safeRelPath(f.path)) throw new Error(`Illegal generated file path: ${f.path}`);
  }
  // Upload in small parallel batches.
  for (let i = 0; i < files.length; i += 4) {
    const batch = files.slice(i, i + 4);
    await Promise.all(
      batch.map((f) => uploadObject(generatedStoragePath(projectId, f.path), Buffer.from(f.content, "utf8"), "text/plain; charset=utf-8"))
    );
  }
  const sb = getSupabase();
  const now = new Date().toISOString();
  const { error } = await sb.from("project_files").upsert(
    files.map((f) => ({
      project_id: projectId,
      path: f.path,
      run_id: runId,
      bytes: Buffer.byteLength(f.content, "utf8"),
      kind: f.kind,
      updated_at: now,
    })),
    { onConflict: "project_id,path" }
  );
  if (error) throw new Error(`Supabase saveGeneratedFiles metadata: ${error.message}`);
}

export async function listGeneratedFiles(projectId: string): Promise<GeneratedFile[]> {
  const sb = getSupabase();
  const { data, error } = await sb.from("project_files").select("path,bytes,kind").eq("project_id", projectId).order("path");
  if (error) throw new Error(`Supabase listGeneratedFiles: ${error.message}`);
  return (data ?? []).map((r) => ({
    path: r.path as string,
    bytes: (r.bytes as number) ?? 0,
    kind: r.kind as GeneratedFile["kind"],
  }));
}

/** Load every generated file WITH content (parallel downloads). */
export async function readGeneratedFileMap(projectId: string): Promise<GeneratedFileContent[]> {
  const metas = await listGeneratedFiles(projectId);
  const out: GeneratedFileContent[] = [];
  for (let i = 0; i < metas.length; i += 6) {
    const batch = metas.slice(i, i + 6);
    const contents = await Promise.all(
      batch.map(async (m) => {
        if (m.bytes > MAX_INLINE_BYTES) return null;
        const bytes = await downloadObject(generatedStoragePath(projectId, m.path));
        if (!bytes) return null;
        return { ...m, content: Buffer.from(bytes).toString("utf8") } satisfies GeneratedFileContent;
      })
    );
    out.push(...(contents.filter((c): c is GeneratedFileContent => c !== null)));
  }
  return out;
}

export async function readGeneratedFile(projectId: string, relPath: string): Promise<GeneratedFileContent | null> {
  const clean = safeRelPath(relPath);
  if (!clean) return null;
  const sb = getSupabase();
  const { data, error } = await sb
    .from("project_files")
    .select("path,bytes,kind")
    .eq("project_id", projectId)
    .eq("path", clean)
    .maybeSingle();
  if (error) throw new Error(`Supabase readGeneratedFile: ${error.message}`);
  if (!data) return null;
  const bytes = (data.bytes as number) ?? 0;
  if (bytes > MAX_INLINE_BYTES) return null;
  const raw = await downloadObject(generatedStoragePath(projectId, clean));
  if (!raw) return null;
  return {
    path: clean,
    bytes,
    kind: data.kind as GeneratedFile["kind"],
    content: Buffer.from(raw).toString("utf8"),
  };
}

/** Remove specific generated files (used when the repair cycle deletes nothing today, but keep the path open). */
export async function deleteGeneratedFiles(projectId: string, relPaths: string[]): Promise<void> {
  if (relPaths.length === 0) return;
  const sb = getSupabase();
  const { error } = await sb.from("project_files").delete().eq("project_id", projectId).in("path", relPaths);
  if (error) throw new Error(`Supabase deleteGeneratedFiles: ${error.message}`);
  await deleteStorageObjects(relPaths.map((p) => generatedStoragePath(projectId, p)));
}

// ── ZIP artifacts ────────────────────────────────────────────

export interface ZipArtifact {
  name: string;
  runId: string | null;
  bytes: number;
  storagePath: string;
  createdAt: string;
}

export async function saveZipArtifact(projectId: string, runId: string, name: string, zip: Uint8Array | Buffer): Promise<ZipArtifact> {
  const storagePath = artifactStoragePath(projectId, name);
  await uploadObject(storagePath, zip, "application/zip");
  const sb = getSupabase();
  const row = {
    project_id: projectId,
    name,
    run_id: runId,
    bytes: zip.byteLength,
    storage_path: storagePath,
    created_at: new Date().toISOString(),
  };
  const { error } = await sb.from("project_artifacts").upsert(row, { onConflict: "project_id,name" });
  if (error) throw new Error(`Supabase saveZipArtifact: ${error.message}`);
  return { name, runId, bytes: zip.byteLength, storagePath, createdAt: row.created_at };
}

export async function listZipArtifacts(projectId: string): Promise<ZipArtifact[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("project_artifacts")
    .select("name,run_id,bytes,storage_path,created_at")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Supabase listZipArtifacts: ${error.message}`);
  return (data ?? []).map((r) => ({
    name: r.name as string,
    runId: (r.run_id as string) ?? null,
    bytes: (r.bytes as number) ?? 0,
    storagePath: r.storage_path as string,
    createdAt: String(r.created_at),
  }));
}

export async function readZipArtifact(projectId: string, name: string): Promise<Uint8Array | null> {
  const art = (await listZipArtifacts(projectId)).find((a) => a.name === name);
  if (!art) return null;
  return downloadObject(art.storagePath);
}

// ── Storage cleanup ──────────────────────────────────────────

/** Delete exact Storage objects (used by project deletion cascade). */
export async function deleteStorageObjects(storagePaths: string[]): Promise<void> {
  const sb = getSupabase();
  for (let i = 0; i < storagePaths.length; i += 100) {
    const { error } = await sb.storage.from(SUPABASE_BUCKET).remove(storagePaths.slice(i, i + 100));
    if (error) throw new Error(`Supabase storage remove: ${error.message}`);
  }
}
