import { supabaseConfigured } from "../src/lib/supabase";
import { listRunnableRunIds, getRunStatus } from "../src/lib/store";
import { startRun } from "../src/lib/engine/engine";

const POLL_MS = Math.max(500, Number(process.env.DEVFORGE_WORKER_POLL_MS || 2500));
const BATCH_SIZE = 3;
const trackedRuns = new Set<string>();
let stopping = false;
let idlePolls = 0;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function pollOnce(): Promise<void> {
  console.log("[worker] Scanning Supabase queue...");
  const ids = await listRunnableRunIds(BATCH_SIZE);
  console.log(`[worker] Queue scan found ${ids.length} runnable run(s): ${ids.join(", ") || "(none)"}`);
  for (const id of ids) {
    try {
      const before = await getRunStatus(id);
      console.log(`[worker] Dispatching ${id}; status before startRun: ${before ?? "missing"}.`);
      await startRun(id, true);
      const after = await getRunStatus(id);
      console.log(`[worker] startRun returned for ${id}; status after: ${after ?? "missing"}.`);
      if (after === "failed") process.exitCode = 1;
      if (after === "running" || after === "queued") trackedRuns.add(id);
    } catch (error) {
      console.error(`[worker] Could not start run ${id}:`, error);
    }
  }

  for (const id of trackedRuns) {
    try {
      const status = await getRunStatus(id);
      if (!status || ["completed", "failed", "cancelled", "paused", "awaiting_approval"].includes(status)) {
        trackedRuns.delete(id);
      }
    } catch (error) {
      console.error(`[worker] Could not check run ${id}:`, error);
    }
  }
}

async function main(): Promise<void> {
  if (!supabaseConfigured()) throw new Error("Worker requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  console.log(`[worker] GitHub Actions runner online; polling every ${POLL_MS}ms.`);

  process.on("SIGTERM", () => { stopping = true; console.log("[worker] SIGTERM received."); });
  process.on("SIGINT", () => { stopping = true; console.log("[worker] SIGINT received."); });

  while (!stopping) {
    try {
      await pollOnce();
      if (trackedRuns.size === 0) {
        idlePolls += 1;
        // Exit shortly after the queue drains. A later enqueue/control action
        // dispatches another workflow run, so no always-on runner is required.
        if (idlePolls >= 3) break;
      } else {
        idlePolls = 0;
      }
    } catch (error) {
      console.error("[worker] Queue poll failed; retrying:", error);
    }
    await sleep(POLL_MS);
  }
  console.log("[worker] Queue is idle; exiting.");
}

main().catch((error) => {
  console.error("[worker] Fatal startup error:", error);
  process.exitCode = 1;
});
