import { NextResponse } from "next/server";
import { getRun, getEvents } from "@/lib/store";
import { jsonError } from "@/lib/validation";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const run = await getRun(params.id);
  if (!run) return jsonError("Run not found", 404);
  const url = new URL(req.url);
  const after = Number(url.searchParams.get("after") ?? 0);
  const { events, index } = await getEvents(params.id, Number.isFinite(after) ? after : 0);
  return NextResponse.json({ events, index, runStatus: run.status });
  } catch (e) {
    return errorResponse("runs/[id]/log#GET", e);
  }
}
