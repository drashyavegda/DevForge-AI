// ─────────────────────────────────────────────────────────────
// SSE live stream — Supabase-backed, serverless-safe.
//
// 1. Re-attaches the engine loop if the run should be executing
//    (lease-guarded; this streaming invocation also KEEPS the loop
//    alive while the client is connected).
// 2. Replays the persisted event log from Postgres.
// 3. Streams new events by cursor-polling the events table —
//    cross-instance safe (events written by ANY engine instance
//    appear here), unlike an in-process bus.
// 4. Closes on terminal state after a final snapshot + `done`.
// ─────────────────────────────────────────────────────────────
import { getRun, getRunStatus, getEvents } from "@/lib/store";
import { startRun } from "@/lib/engine/engine";
import { jsonError } from "@/lib/validation";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";

export const dynamic = "force-dynamic";
// Raise this on Vercel Pro/Fluid for longer single-connection streams;
// the client reconnects automatically when the cap is hit and the lease
// mechanism guarantees the run keeps progressing across reconnects.
export const maxDuration = 60;

const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const POLL_MS = 700;

export async function GET(req: Request, { params }: { params: { id: string } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const runId = params.id;
  const initialStatus = await getRunStatus(runId);
  if (!initialStatus) return jsonError("Run not found", 404);

  // Re-attach point (lease-guarded, cheap when someone already owns it).
  if (["queued", "running"].includes(initialStatus)) {
    void startRun(runId).catch(() => {});
  }

  const encoder = new TextEncoder();
  let streamCleanup: () => void = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let lastSeq = 0;
      let idleTicks = 0;
      const safeEnqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      const timers: ReturnType<typeof setInterval>[] = [];
      const cleanup = () => {
        closed = true;
        for (const t of timers) clearInterval(t);
        try { controller.close(); } catch { /* already closed */ }
      };
      streamCleanup = cleanup;

      void (async () => {
        try {
          // 1. Replay persisted history (paged).
          const replay = await getEvents(runId, 0);
          lastSeq = replay.index;
          for (const ev of replay.events) safeEnqueue(`data: ${JSON.stringify(ev)}\n\n`);

          // 2. Current snapshot.
          const snap = await getRun(runId);
          safeEnqueue(`event: run_state\ndata: ${JSON.stringify(snap)}\n\n`);
          if (snap && TERMINAL.has(snap.status)) {
            safeEnqueue(`event: done\ndata: {}\n\n`);
            cleanup();
            return;
          }

          // 3. Cursor polling + heartbeat + terminal watch.
          const poll = setInterval(() => {
            void (async () => {
              if (closed) return;
              try {
                const { events, index } = await getEvents(runId, lastSeq);
                if (events.length > 0) {
                  lastSeq = index;
                  idleTicks = 0;
                  for (const ev of events) safeEnqueue(`data: ${JSON.stringify(ev)}\n\n`);
                } else {
                  idleTicks++;
                  // No new events for a few seconds → the owning invocation
                  // may have frozen. Attempt a cheap lease-guarded re-attach.
                  if (idleTicks >= 5) void startRun(runId).catch(() => {});
                }
                const status = await getRunStatus(runId);
                if (status && TERMINAL.has(status)) {
                  const final = await getRun(runId);
                  safeEnqueue(`event: run_state\ndata: ${JSON.stringify(final)}\n\n`);
                  safeEnqueue(`event: done\ndata: {}\n\n`);
                  cleanup();
                }
              } catch {
                /* transient DB error — next tick retries */
              }
            })();
          }, POLL_MS);

          const heartbeat = setInterval(() => safeEnqueue(`: hb ${Date.now()}\n\n`), 15000);
          timers.push(poll, heartbeat);
        } catch (err) {
          safeEnqueue(`event: run_state\ndata: ${JSON.stringify({ error: String(err) })}\n\n`);
          cleanup();
        }
      })();

      req.signal.addEventListener("abort", cleanup);
    },
    cancel() {
      // Consumer cancelled the stream (proxy/test runner/direct cancel) —
      // same cleanup path as a client disconnect: stop all polling timers.
      streamCleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
  } catch (e) {
    return errorResponse("runs/[id]/events#GET", e);
  }
}
