import { NextResponse } from "next/server";
import { getRun } from "@/lib/store";
import { jsonError } from "@/lib/validation";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";
 

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const run = await getRun(params.id);
  if (!run) return jsonError("Run not found", 404);

  // Read-only status endpoint; the persistent worker owns execution.
  return NextResponse.json({ run });
  } catch (e) {
    return errorResponse("runs/[id]#GET", e);
  }
}
