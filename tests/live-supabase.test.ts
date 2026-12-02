// ─────────────────────────────────────────────────────────────
// LIVE Supabase integration test — runs ONLY when real credentials
// are present:
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx vitest run tests/live-supabase.test.ts
//
// It verifies the real thing end-to-end: schema applied (migration
// 0001), project CRUD, a FULL engine run persisted to your database,
// Storage uploads/downloads, and cleanup. Nothing is mocked.
// ─────────────────────────────────────────────────────────────
import { describe, it, expect, beforeAll } from "vitest";

const hasCreds = !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;

const TERMINAL = new Set(["completed", "failed", "cancelled"]);

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs: number, intervalMs = 500): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

describe.skipIf(!hasCreds)("live Supabase integration", () => {
  let store: typeof import("../src/lib/store");
  let engine: typeof import("../src/lib/engine/engine");
  let files: typeof import("../src/lib/generated-files");
  let projectId: string | null = null;

  beforeAll(async () => {
    if (!hasCreds) return;
    store = await import("../src/lib/store");
    engine = await import("../src/lib/engine/engine");
    files = await import("../src/lib/generated-files");
    // Schema probe: fail fast with an actionable message if the migration
    // hasn't been applied to this project.
    try {
      await store.listProjects();
    } catch (err) {
      throw new Error(
        `Supabase schema check failed: ${err instanceof Error ? err.message : String(err)} — ` +
          `apply supabase/migrations/0001_init.sql first (Dashboard → SQL Editor, or \`supabase db push\`).`
      );
    }
  });

  it(
    "creates a project, runs the full pipeline against the live database, verifies artifacts, cleans up",
    async () => {
      const project = await store.createProject({
        name: `Live E2E ${Date.now()}`,
        idea:
          "Build a modern personal finance management application. Track income and expenses by category, set monthly budgets, see balance and spending breakdown on a dashboard.",
        description: "live integration test",
        audience: "",
        stack: "",
        projectType: "web-app",
        requirements: "",
        requireApproval: false,
        sample: false,
      });
      projectId = project.id;

      const run = await engine.createRunForProject(project);
      await engine.startRun(run.id);

      const finished = await waitFor(async () => {
        const r = await store.getRun(run.id);
        return r && TERMINAL.has(r.status) ? r : null;
      }, 300000);

      expect(finished.status, finished.status === "failed" ? JSON.stringify(Object.values(finished.nodes).filter((n) => n.status === "failed").map((n) => n.error)) : "").toBe("completed");

      const qa = finished.artifacts.qa?.payload as { verdict: string; tests: { total: number; failed: number } } | undefined;
      expect(qa?.verdict).toBe("pass");
      expect(qa!.tests.failed).toBe(0);

      const persisted = await files.listGeneratedFiles(project.id);
      expect(persisted.length).toBeGreaterThanOrEqual(20);

      const serverJs = await files.readGeneratedFile(project.id, "server/index.js");
      expect(serverJs?.content).toBeTruthy();

      const zips = await files.listZipArtifacts(project.id);
      expect(zips.length).toBeGreaterThanOrEqual(1);
      const zip = await files.readZipArtifact(project.id, zips[0].name);
      expect(zip).not.toBeNull();
      expect(Buffer.from(zip!).subarray(0, 2).toString()).toBe("PK");

      // Events survived the round trip (replayable log).
      const { events } = await store.getEvents(run.id, 0);
      expect(events.length).toBeGreaterThanOrEqual(20);
    },
    360000
  );

  it("deletes the project and cascades cleanly", async () => {
    if (!projectId) return; // previous test failed / skipped
    const ok = await store.deleteProject(projectId);
    expect(ok).toBe(true);
    expect(await store.getProject(projectId)).toBeNull();
    expect(await store.listRunsForProject(projectId)).toEqual([]);
    projectId = null;
  });
});
