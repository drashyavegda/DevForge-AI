import { NextResponse } from "next/server";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";
import { getRun } from "@/lib/store";
import { ControlSchema, jsonError, formatZodError } from "@/lib/validation";
import { rateLimit, clientKey } from "@/lib/ratelimit";
import { control } from "@/lib/engine/engine";
import { dispatchDevForgeWorker } from "@/lib/github-actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: { id: string } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const rl = rateLimit(clientKey(req), 60);
  if (!rl.ok) return jsonError(`Rate limit exceeded. Retry in ${rl.retryAfterSec}s.`, 429);

  const run = await getRun(params.id);
  if (!run) return jsonError("Run not found", 404);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid JSON body");
  }
  const parsed = ControlSchema.safeParse(body);
  if (!parsed.success) return jsonError(formatZodError(parsed.error), 422);

  const result = await control(params.id, parsed.data.action, parsed.data.feedback);
  if (!result.ok) return NextResponse.json(result, { status: 409 });

  let workerDispatch: { ok: boolean; error?: string } | null = null;
  if (["resume", "approve", "request_changes"].includes(parsed.data.action)) {
    try {
      await dispatchDevForgeWorker();
      workerDispatch = { ok: true };
    } catch (dispatchError) {
      const message = dispatchError instanceof Error ? dispatchError.message : String(dispatchError);
      console.error(`[api:runs/[id]/control] Worker dispatch deferred: ${message}`);
      workerDispatch = { ok: false, error: message };
    }
  }
  return NextResponse.json({ ...result, workerDispatch }, { status: 200 });
  } catch (e) {
    return errorResponse("runs/[id]/control#POST", e);
  }
}
