import { supabaseConfigured } from "../src/lib/supabase";
import { listRunnableRunIds } from "../src/lib/store";
import { startRun } from "../src/lib/engine/engine";

const POLL_MS = Math.max(500, Number(process.env.DEVFORGE_WORKER_POLL_MS || 2500));
const BATCH_SIZE = 3;
let stopping = false;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function pollOnce(): Promise<void> {
  const ids = await listRunnableRunIds(BATCH_SIZE);
  await Promise.all(ids.map(async (id) => {
    try {
      // startRun acquires the database lease before scheduling the loop.
      // This process stays alive while the loop runs; HTTP routes never do this.
      await startRun(id);
    } catch (error) {
      console.error(`[worker] Could not start run ${id}:`, error);
    }
  }));
}
async function main(): Promise<void> {
  if (!supabaseConfigured()) throw new Error("Worker requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  console.log(`[worker] Online; polling every ${POLL_MS}ms.`);
  process.on("SIGTERM", () => { stopping = true; console.log("[worker] SIGTERM received."); });
  process.on("SIGINT", () => { stopping = true; console.log("[worker] SIGINT received."); });
  while (!stopping) {
    try { await pollOnce(); }
    catch (error) { console.error("[worker] Queue poll failed; retrying:", error); }
    await sleep(POLL_MS);
  }
  console.log("[worker] Queue polling stopped.");
}
main().catch((error) => { console.error("[worker] Fatal startup error:", error); process.exitCode = 1; });
