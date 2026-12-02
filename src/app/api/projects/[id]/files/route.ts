import { NextResponse } from "next/server";
import { getProject } from "@/lib/store";
import { listGeneratedFiles, listZipArtifacts } from "@/lib/generated-files";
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

  // Generated files (Supabase metadata) + delivery artifacts (ZIP rows).
  const [files, artifacts] = await Promise.all([
    listGeneratedFiles(project.id),
    listZipArtifacts(project.id),
  ]);

  return NextResponse.json({
    project: { id: project.id, name: project.name, status: project.status },
    files: [
      ...artifacts.map((a) => ({ path: `artifacts/${a.name}`, bytes: a.bytes, isDir: false, area: "artifact" as const })),
      ...files.map((f) => ({ ...f, isDir: false, area: "generated" as const })),
    ],
  });
  } catch (e) {
    return errorResponse("projects/[id]/files#GET", e);
  }
}
