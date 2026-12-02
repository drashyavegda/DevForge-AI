import { NextResponse } from "next/server";
import path from "path";
import { getProject } from "@/lib/store";
import { readGeneratedFile } from "@/lib/generated-files";
import { jsonError } from "@/lib/validation";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_INLINE = 512 * 1024; // 512 KB inline limit
const TEXT_EXT = new Set([".js", ".mjs", ".cjs", ".json", ".md", ".css", ".html", ".yml", ".yaml", ".txt", ".ts", ".tsx", ".gitignore", ".dockerignore"]);

export async function GET(_req: Request, { params }: { params: { id: string; path: string[] } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const project = await getProject(params.id);
  if (!project) return jsonError("Project not found", 404);

  const rel = params.path.join("/");
  // readGeneratedFile validates the relative path (blocks absolute paths
  // and traversal) before it can become a Storage key.
  const file = await readGeneratedFile(project.id, rel);
  if (!file) return jsonError("File not found", 404);

  const ext = path.extname(file.path).toLowerCase();
  const isText =
    TEXT_EXT.has(ext) || file.path.endsWith(".env.example") || file.path.endsWith(".gitignore") || file.path.endsWith(".dockerignore");
  return NextResponse.json({
    path: file.path,
    bytes: file.bytes,
    truncated: file.content.length > MAX_INLINE,
    content: isText ? file.content.slice(0, MAX_INLINE) : null,
    binary: !isText,
  });
  } catch (e) {
    return errorResponse("projects/[id]/files/[...path]#GET", e);
  }
}
