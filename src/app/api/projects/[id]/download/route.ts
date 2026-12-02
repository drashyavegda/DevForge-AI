// ─────────────────────────────────────────────────────────────
// ZIP download — packaged from the SUPABASE-persisted files.
//   • Completed runs: reuses the deliver stage's artifact ZIP when it
//     belongs to the latest run (built after every repair cycle).
//   • Otherwise: packages the current persisted files on demand and
//     stores the result as the project's artifact for reuse.
// ─────────────────────────────────────────────────────────────
import { getProject } from "@/lib/store";
import {
  listGeneratedFiles,
  listZipArtifacts,
  readZipArtifact,
  readGeneratedFileMap,
  saveZipArtifact,
} from "@/lib/generated-files";
import { zipFiles } from "@/lib/zip";
import { jsonError } from "@/lib/validation";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const project = await getProject(params.id);
  if (!project) return jsonError("Project not found", 404);

  const files = await listGeneratedFiles(project.id);
  if (files.length === 0) {
    return jsonError("No generated project to download yet. Run the AI company first.", 409);
  }

  // Prefer the deliver-stage ZIP if it matches the latest run (fresh).
  const artifacts = await listZipArtifacts(project.id);
  const latestRunId = project.latestRunId ?? null;
  const fresh = latestRunId ? artifacts.find((a) => a.runId === latestRunId) : undefined;
  let zip: Uint8Array | null = null;
  if (fresh) {
    zip = await readZipArtifact(project.id, fresh.name);
  }

  if (!zip) {
    // Package on demand from the persisted files, then cache as artifact.
    const fileMap = await readGeneratedFileMap(project.id);
    zip = await zipFiles(fileMap.map((f) => ({ path: f.path, content: f.content })));
    const name = `${latestRunId ?? project.id}-project.zip`;
    await saveZipArtifact(project.id, latestRunId ?? "ondemand", name, zip).catch(() => {
      // Artifact caching is an optimization — the download still works.
    });
  }

  const filename = `${project.name.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase() || "devforge-project"}.zip`;
  return new Response(Buffer.from(zip) as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Length": String(zip.byteLength),
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
  } catch (e) {
    return errorResponse("projects/[id]/download#GET", e);
  }
}
