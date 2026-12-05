// ─────────────────────────────────────────────────────────────
// Read-only SSE stream. The persistent worker owns execution.
// Events are replayed and polled from Supabase; reconnects are safe.
// ─────────────────────────────────────────────────────────────
import { getRun, getRunStatus, getEvents } from "@/lib/store";
import { jsonError } from "@/lib/validation";
import { supabaseConfigured } from "@/lib/supabase";
import { errorResponse } from "@/lib/api-error";

export const dynamic = "force-dynamic";
// Read-only stream; worker execution is independent of this limit.
export const maxDuration = 60;

const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const POLL_MS = 700;

export async function GET(req: Request, { params }: { params: { id: string } }) {
  if (!supabaseConfigured()) return jsonError("Supabase is not configured — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as server env vars and apply supabase/migrations/0001_init.sql (see README).", 503);
  try {
  const runId = params.id;
  const initialStatus = await getRunStatus(runId);
  if (!initialStatus) return jsonError("Run not found", 404);

   const encoder = new TextEncoder();
  let streamCleanup: () => void = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let lastSeq = 0;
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
                   for (const ev of events) safeEnqueue(`data: ${JSON.stringify(ev)}\n\n`);
                } else {
                  // No new event arrived; continue polling. The worker
                  // independently owns execution and crash recovery.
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
