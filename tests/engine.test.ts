// ─────────────────────────────────────────────────────────────
// End-to-end engine tests on the in-memory Supabase fake.
//
// The FULL deterministic pipeline runs for real: 12 workflow stages,
// real file generation, real QA child processes (node --check,
// node --test, boot + CRUD smoke), real static security scan, real
// ZIP packaging into fake Storage. No LLM key → deterministic mode,
// exactly like the no-credentials deployment.
//
// Control-surface tests (pause/resume/cancel/approve/request_changes)
// are made deterministic by seeding run state instead of racing the
// fast pipeline.
// ─────────────────────────────────────────────────────────────
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

vi.mock("@supabase/supabase-js", async () => {
  const { createFakeSupabaseClient } = await import("./helpers/fake-supabase");
  return { createClient: createFakeSupabaseClient };
});

let root: string;
let tmpRoot: string;
let store: typeof import("../src/lib/store");
let files: typeof import("../src/lib/generated-files");
let engine: typeof import("../src/lib/engine/engine");
let graph: typeof import("../src/lib/engine/graph");
let fakeDb: import("./helpers/fake-supabase").FakeDatabase;
let fakeStorage: import("./helpers/fake-supabase").FakeStorage;
let resetLlmConfigCache: () => void;

const DEMO_IDEA =
  "Build a modern personal finance management application. Track income and expenses by category, set monthly budgets, see balance and spending breakdown on a dashboard.";

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "devforge-engine-test-"));
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "devforge-scratch-test-"));
  process.env.SUPABASE_URL = "https://fake.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-service-role-key";
  process.env.DEVFORGE_NODE_TIMEOUT_MS = "120000";
  process.env.DEVFORGE_TMP_DIR = tmpRoot;
  process.env.DEVFORGE_LEASE_TTL_SEC = "5";
  // Guarantee deterministic mode regardless of the ambient environment.
  for (const k of ["OPENAI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"]) {
    delete process.env[k];
  }
  const fake = await import("./helpers/fake-supabase");
  fakeDb = fake.fakeDb;
  fakeStorage = fake.fakeStorage;
  store = await import("../src/lib/store");
  files = await import("../src/lib/generated-files");
  engine = await import("../src/lib/engine/engine");
  graph = await import("../src/lib/engine/graph");
  resetLlmConfigCache = (await import("../src/lib/llm")).resetLlmConfigCache;
  resetLlmConfigCache();
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

beforeEach(() => {
  fakeDb.clear();
  fakeStorage.clear();
  resetLlmConfigCache();
});

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs = 120000, intervalMs = 250): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

async function createDemoProject(over: Record<string, unknown> = {}) {
  return store.createProject({
    name: "FinFlow (test)",
    idea: DEMO_IDEA,
    description: "test",
    audience: "",
    stack: "",
    projectType: "web-app",
    requirements: "",
    requireApproval: false,
    sample: false,
    ...over,
  });
}

const TERMINAL = new Set(["completed", "failed", "cancelled"]);

describe("orchestration engine (full deterministic run)", () => {
  it(
    "runs the whole pipeline for real and lands every deliverable in Supabase",
    async () => {
      const project = await createDemoProject();
      const run = await engine.createRunForProject(project);
      expect(run.mode).toBe("deterministic");

      await engine.startRun(run.id);

      const finished = await waitFor(async () => {
        const r = await store.getRun(run.id);
        return r && TERMINAL.has(r.status) ? r : null;
      });

      expect(finished!.status).toBe("completed");
      expect(finished!.durationMs).toBeGreaterThan(0);

      // All 12 workflow stages settled: completed, except "fix" which is
      // legitimately SKIPPED (QA passed → the repair edge is closed).
      const statuses = Object.values(finished!.nodes).map((n) => n.status);
      expect(statuses).toHaveLength(12);
      expect(statuses.every((s) => s === "completed" || s === "skipped")).toBe(true);
      expect(finished!.nodes.fix?.status).toBe("skipped");
      expect(statuses.filter((s) => s === "completed")).toHaveLength(11);

      // Agent floor reflects real work.
      expect(Object.values(finished!.agentStatus).every((s) => s === "completed")).toBe(true);

      // QA really executed: syntax + unit tests + boot/CRUD checks.
      const qa = finished!.artifacts.qa!.payload as {
        verdict: string;
        tests: { passed: number; failed: number; total: number };
        checks: { name: string; type: string; passed: boolean }[];
      };
      expect(qa.verdict).toBe("pass");
      expect(qa.tests.total).toBeGreaterThan(10);
      expect(qa.tests.failed).toBe(0);
      expect(qa.checks.some((c) => c.type === "syntax" && c.passed)).toBe(true);
      expect(qa.checks.some((c) => c.type === "unit-test" && c.passed)).toBe(true);
      expect(qa.checks.some((c) => c.type === "boot" && c.passed)).toBe(true);
      // QA must NOT report a server filesystem path (Supabase is the store now).
      expect(JSON.stringify(qa.checks)).not.toContain("/tmp/devforge-");

      // Security really scanned the persisted files.
      const sec = finished!.artifacts.security!.payload as { score: number; stats: { filesScanned: number } };
      expect(sec.score).toBe(100);
      expect(sec.stats.filesScanned).toBeGreaterThanOrEqual(20);

      // CEO review passed, grounded in the real gates.
      const review = finished!.artifacts.review!.payload as { verdict: string };
      expect(review.verdict).toBe("pass");

      // Developer artifact: 21 real files.
      const dev = finished!.artifacts.develop!.payload as { files: { path: string }[]; totalBytes: number };
      expect(dev.files).toHaveLength(21);
      expect(dev.totalBytes).toBeGreaterThan(10000);

      // Files persisted in Supabase (metadata rows + Storage objects).
      const persisted = await files.listGeneratedFiles(project.id);
      expect(persisted).toHaveLength(21);
      expect(fakeStorage.objects.has(`projects/${project.id}/files/server/index.js`)).toBe(true);
      const serverJs = await files.readGeneratedFile(project.id, "server/index.js");
      expect(serverJs?.content).toContain("createServer");

      // Deliver stage packaged a real ZIP into Storage.
      const zipArtifacts = await files.listZipArtifacts(project.id);
      expect(zipArtifacts.some((a) => a.name === `${run.id}-project.zip`)).toBe(true);
      const deliver = finished!.artifacts.deliver!.payload as { zip: string; zipBytes: number; fileCount: number };
      expect(deliver.fileCount).toBe(21);
      expect(deliver.zipBytes).toBeGreaterThan(1000);
      const zipBytes = await files.readZipArtifact(project.id, `${run.id}-project.zip`);
      expect(zipBytes).not.toBeNull();
      // ZIP magic bytes — a real archive.
      expect(Buffer.from(zipBytes!).subarray(0, 2).toString()).toBe("PK");

      // Event log persisted (replayable).
      const { events } = await store.getEvents(run.id, 0);
      expect(events.length).toBeGreaterThanOrEqual(20);
      expect(events[0].type).toBe("run_started");
      expect(events[events.length - 1].type).toBe("run_completed");

      // Project status + lease released after finalize.
      const p2 = await store.getProject(project.id);
      expect(p2?.status).toBe("completed");
      expect(p2?.latestRunId).toBe(run.id);
      await waitFor(async () => ((await store.leaseActive(run.id)) === false ? true : null), 10000);
    },
    180000
  );

  it("cancel control stops an in-flight run honestly", async () => {
    const project = await createDemoProject();
    const run = await engine.createRunForProject(project);
    await engine.startRun(run.id);

    // Wait for the first stage to complete, then cancel.
    await waitFor(async () => {
      const r = await store.getRun(run.id);
      return r?.nodes.intake?.status === "completed" ? r : null;
    }, 30000);

    const res = await engine.control(run.id, "cancel");
    expect(res.ok).toBe(true);

    const finished = await waitFor(async () => {
      const r = await store.getRun(run.id);
      return r && TERMINAL.has(r.status) ? r : null;
    }, 30000);
    expect(finished!.status).toBe("cancelled");

    const p2 = await store.getProject(project.id);
    expect(p2?.status).toBe("cancelled");
  }, 90000);

  it(
    "approval gate: pauses for a human, resumes on approve, completes",
    async () => {
      const project = await createDemoProject({ requireApproval: true });
      const run = await engine.createRunForProject(project);
      await engine.startRun(run.id);

      const gated = await waitFor(async () => {
        const r = await store.getRun(run.id);
        return r?.status === "awaiting_approval" ? r : null;
      }, 60000);
      expect(gated!.approval?.nodeId).toBe("architecture");
      // The gate released the loop (lease back so another instance could take over).
      await waitFor(async () => ((await store.leaseActive(run.id)) === false ? true : null), 10000);

      const res = await engine.control(run.id, "approve");
      expect(res.ok).toBe(true);
      // Simulate the persistent worker's next queue poll after approval.
      await engine.startRun(run.id);

      const finished = await waitFor(async () => {
        const r = await store.getRun(run.id);
        return r && TERMINAL.has(r.status) ? r : null;
      }, 180000);
      expect(finished!.status).toBe("completed");
      expect(finished!.approvalResolvedFor).toContain("architecture");
      expect(finished!.artifacts.deliver).toBeTruthy();
    },
    240000
  );

  it(
    "request_changes reworks architecture with feedback, then completes",
    async () => {
      const project = await createDemoProject({ requireApproval: true });
      const run = await engine.createRunForProject(project);
      await engine.startRun(run.id);

      await waitFor(async () => {
        const r = await store.getRun(run.id);
        return r?.status === "awaiting_approval" ? r : null;
      }, 60000);

      const firstArchSummary = (await store.getRun(run.id))!.artifacts.architecture!.summary;

      const res = await engine.control(run.id, "request_changes", "Prefer a simpler data model.");
      expect(res.ok).toBe(true);
      // Simulate the persistent worker picking up the reworked run.
      await engine.startRun(run.id);

      // Second gate after the rework.
      await waitFor(async () => {
        const r = await store.getRun(run.id);
        return r?.status === "awaiting_approval" && r.approval ? r : null;
      }, 120000);

      const reworked = await store.getRun(run.id);
      expect(reworked?.architectureFeedback).toBe("Prefer a simpler data model.");
      expect(reworked?.approvalResolvedFor).toContain("architecture:changes");

      await engine.control(run.id, "approve");
      // Worker resumes the run after the approval gate.
      await engine.startRun(run.id);
      const finished = await waitFor(async () => {
        const r = await store.getRun(run.id);
        return r && TERMINAL.has(r.status) ? r : null;
      }, 180000);
      expect(finished!.status).toBe("completed");
      expect(firstArchSummary).toBeTruthy();
    },
    300000
  );
});

describe("control surface (deterministic, seeded states)", () => {
  it("pause halts the loop, resume re-attaches it, cancel finalizes", async () => {
    const project = await createDemoProject();
    const run = await engine.createRunForProject(project);

    // Seed: pretend a stage is in-flight (the loop will idle-wait on it,
    // exactly like a slow node) — no real execution needed for this test.
    await store.updateRun(run.id, {
      status: "running",
      nodes: {
        ...run.nodes,
        intake: { nodeId: "intake", status: "running", attempts: 1, startedAt: new Date().toISOString() },
      },
    });
    await engine.startRun(run.id);
    await waitFor(async () => (engine.isRunLoopActive(run.id) ? true : null), 5000);

    // Pause → loop must exit and release the lease.
    const paused = await engine.control(run.id, "pause");
    expect(paused.ok).toBe(true);
    await waitFor(async () => ((await store.leaseActive(run.id)) === false ? true : null), 10000);
    expect((await store.getRun(run.id))?.status).toBe("paused");

    // Resume → status running again; loop re-attaches (lease held once more).
    const resumed = await engine.control(run.id, "resume");
    expect(resumed.ok).toBe(true);
    // The persistent worker claims the resumed run on its next poll.
    await engine.startRun(run.id);
    expect((await store.getRun(run.id))?.status).toBe("running");
    await waitFor(async () => ((await store.leaseActive(run.id)) === true ? true : null), 10000);

    // Cancel → finalized as cancelled even with a stage "in flight".
    const cancelled = await engine.control(run.id, "cancel");
    expect(cancelled.ok).toBe(true);
    const finished = await waitFor(async () => {
      const r = await store.getRun(run.id);
      return r && TERMINAL.has(r.status) ? r : null;
    }, 15000);
    expect(finished!.status).toBe("cancelled");
  }, 60000);

  it("pause is rejected for runs that are not running", async () => {
    const project = await createDemoProject();
    const run = await engine.createRunForProject(project); // queued, no loop
    const res = await engine.control(run.id, "pause");
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/queued/);
  });

  it("startRun is idempotent while a lease is held elsewhere", async () => {
    const project = await createDemoProject();
    const run = await engine.createRunForProject(project);
    expect(await store.tryAcquireLease(run.id, "other-instance", 30)).toBe(true);
    await engine.startRun(run.id); // must be a cheap no-op
    expect(engine.isRunLoopActive(run.id)).toBe(false);
    expect((await store.getRun(run.id))?.status).toBe("queued");
  });
});

describe("graph resolution logic", () => {
  // isReady only reads nodes/artifacts/debugCycles/maxDebugCycles — the cast
  // narrows to that minimal shape instead of the full RunState.
  type GraphRun = Parameters<typeof graph.isReady>[1];
  const baseRun = (overrides: Record<string, unknown> = {}): GraphRun =>
    ({
      nodes: Object.fromEntries(
        graph.NODES.map((n) => [n.id, { nodeId: n.id, status: "pending", attempts: 0 }])
      ),
      artifacts: {},
      debugCycles: 0,
      maxDebugCycles: 3,
      ...overrides,
    }) as unknown as GraphRun;

  it("intake is ready at start; qa is not", () => {
    const run = baseRun();
    expect(graph.isReady(graph.NODE_BY_ID.get("intake")!, run)).toBe(true);
    expect(graph.isReady(graph.NODE_BY_ID.get("qa")!, run)).toBe(false);
  });

  it("routes QA-pass to security and skips fix", () => {
    const run = baseRun({
      artifacts: { qa: { agent: "qa", nodeId: "qa", mode: "deterministic", finishedAt: "", durationMs: 0, summary: "", payload: { verdict: "pass" } } },
    });
    for (const id of ["intake", "planning", "research", "architecture", "design", "develop", "qa"] as const) {
      run.nodes[id] = { nodeId: id, status: "completed", attempts: 1 };
    }
    expect(graph.isReady(graph.NODE_BY_ID.get("security")!, run)).toBe(true);
    expect(graph.isReady(graph.NODE_BY_ID.get("fix")!, run)).toBe(false);
  });

  it("routes QA-fail to fix when repair budget remains and LLM exists", () => {
    process.env.OPENAI_API_KEY = "test-key-for-graph-logic";
    resetLlmConfigCache();
    try {
      const run = baseRun({
        artifacts: { qa: { agent: "qa", nodeId: "qa", mode: "deterministic", finishedAt: "", durationMs: 0, summary: "", payload: { verdict: "fail" } } },
      });
      for (const id of ["intake", "planning", "research", "architecture", "design", "develop", "qa"] as const) {
        run.nodes[id] = { nodeId: id, status: "completed", attempts: 1 };
      }
      expect(graph.isReady(graph.NODE_BY_ID.get("fix")!, run)).toBe(true);
      expect(graph.isReady(graph.NODE_BY_ID.get("security")!, run)).toBe(false);
    } finally {
      delete process.env.OPENAI_API_KEY;
      resetLlmConfigCache();
    }
  });

  it("does not loop forever: fix budget exhausted blocks further fix edges", () => {
    process.env.OPENAI_API_KEY = "test-key-for-graph-logic";
    resetLlmConfigCache();
    try {
      const run = baseRun({
        debugCycles: 3,
        artifacts: { qa: { agent: "qa", nodeId: "qa", mode: "deterministic", finishedAt: "", durationMs: 0, summary: "", payload: { verdict: "fail" } } },
      });
      for (const id of ["intake", "planning", "research", "architecture", "design", "develop", "qa", "fix"] as const) {
        run.nodes[id] = { nodeId: id, status: "completed", attempts: 1 };
      }
      expect(graph.isReady(graph.NODE_BY_ID.get("fix")!, run)).toBe(false);
    } finally {
      delete process.env.OPENAI_API_KEY;
      resetLlmConfigCache();
    }
  });
});


it("marks an authenticated-provider failure as failed rather than delivering fallback output", async () => {
  process.env.DEVFORGE_LLM_PROVIDER = "groq";
  process.env.GROQ_API_KEY = "fake-key-for-test";
  resetLlmConfigCache();
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("invalid", { status: 401 }));
  try {
    const project = await createDemoProject();
    const run = await engine.createRunForProject(project);
    await engine.startRun(run.id, true);
    const finished = await store.getRun(run.id);
    expect(finished?.status).toBe("failed");
    const failedNode = Object.values(finished?.nodes ?? {}).find((node) => node.status === "failed");
    expect(failedNode?.error).toContain("groq HTTP 401");
    expect(finished?.usage.llmErrors).toBeGreaterThan(0);
    expect(finished?.artifacts.deliver).toBeUndefined();
  } finally {
    fetchSpy.mockRestore();
    delete process.env.DEVFORGE_LLM_PROVIDER; delete process.env.GROQ_API_KEY;
    resetLlmConfigCache();
  }
}, 120000);

it("does not report success when mandatory stages are skipped and QA is absent", async () => {
  const project = await createDemoProject();
  const run = await engine.createRunForProject(project);
  const nodes = Object.fromEntries(Object.entries(run.nodes).map(([id, node]) => [id, { ...node, status: "skipped" as const }]));
  await store.updateRun(run.id, { nodes });
  await engine.startRun(run.id, true);
  const finished = await store.getRun(run.id);
  expect(finished?.status).toBe("failed");
  expect(finished?.artifacts.deliver).toBeUndefined();
}, 120000);
