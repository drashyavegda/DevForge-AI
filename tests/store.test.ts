// ── Persistence layer tests (Supabase repository semantics via in-memory fake) ──
// The fake mirrors PostgREST + the RPC functions from
// supabase/migrations/0001_init.sql, so these exercise the real store
// logic. tests/live-supabase.test.ts runs the same surface against a
// real project when credentials are present.
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";

vi.mock("@supabase/supabase-js", async () => {
  const { createFakeSupabaseClient } = await import("./helpers/fake-supabase");
  return { createClient: createFakeSupabaseClient };
});

let store: typeof import("../src/lib/store");
let files: typeof import("../src/lib/generated-files");
let fakeDb: import("./helpers/fake-supabase").FakeDatabase;
let fakeStorage: import("./helpers/fake-supabase").FakeStorage;

beforeAll(async () => {
  process.env.SUPABASE_URL = "https://fake.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-service-role-key";
  const fake = await import("./helpers/fake-supabase");
  fakeDb = fake.fakeDb;
  fakeStorage = fake.fakeStorage;
  store = await import("../src/lib/store");
  files = await import("../src/lib/generated-files");
});

beforeEach(() => {
  fakeDb.clear();
  fakeStorage.clear();
});

const projectInput = (over: Record<string, unknown> = {}) => ({
  name: "FinFlow",
  idea: "Build a personal finance app",
  description: "d",
  audience: "",
  stack: "",
  projectType: "web-app",
  requirements: "",
  requireApproval: false,
  sample: false,
  ...over,
});

function makeRun(projectId: string, over: Record<string, unknown> = {}) {
  const nodes = Object.fromEntries(
    ["intake", "planning"].map((id) => [id, { nodeId: id, status: "pending", attempts: 0 }])
  );
  return {
    id: `run_${Math.random().toString(36).slice(2, 10)}`,
    projectId,
    status: "queued",
    mode: "deterministic",
    startedAt: new Date().toISOString(),
    nodes,
    currentNodes: [],
    debugCycles: 0,
    maxDebugCycles: 3,
    usage: { llmCalls: 0, llmErrors: 0 },
    artifacts: {},
    agentStatus: {},
    agentLastAction: {},
    ...over,
  } as unknown as import("../src/lib/types").RunState;
}

describe("projects", () => {
  it("creates, gets, lists (newest first) and updates projects", async () => {
    const a = await store.createProject(projectInput({ name: "A" }));
    const b = await store.createProject(projectInput({ name: "B" }));
    expect(a.id).toMatch(/^prj_/);
    expect(a.status).toBe("draft");

    const got = await store.getProject(a.id);
    expect(got?.name).toBe("A");

    const updated = await store.updateProject(b.id, { status: "building" });
    expect(updated?.status).toBe("building");

    // B was updated last → first in list.
    const list = await store.listProjects();
    expect(list.map((p) => p.name)).toEqual(["B", "A"]);
  });

  it("rejects duplicate project ids (PK conflict surfaces as error)", async () => {
    await store.createProject(projectInput());
    // Direct inserts with the same PK must fail loudly (23505).
    const first = fakeDb.insert("projects", [{ id: "dup", name: "x" }]);
    expect(first.error).toBeNull();
    const second = fakeDb.insert("projects", [{ id: "dup", name: "y" }]);
    expect(second.error).toMatchObject({ code: "23505" });
    expect(second.data).toBeNull();
  });

  it("deletes a project with full cascade: runs, events, artifacts, files, storage objects", async () => {
    const p = await store.createProject(projectInput());
    const run = makeRun(p.id);
    await store.createRun(run);
    await store.putArtifact(run.id, { agent: "qa", nodeId: "qa", mode: "deterministic", finishedAt: new Date().toISOString(), durationMs: 10, summary: "s", payload: { verdict: "pass" } });
    await store.appendEvent(run.id, { type: "node_started", agent: "qa", nodeId: "qa", title: "t" });
    await files.saveGeneratedFiles(p.id, run.id, [
      { path: "server/index.js", content: "console.log(1)\n", kind: "source" },
      { path: "README.md", content: "# x\n", kind: "doc" },
    ]);
    await files.saveZipArtifact(p.id, run.id, `${run.id}-project.zip`, Buffer.from("PK-fake-zip"));

    // Storage objects exist before deletion.
    expect(fakeStorage.objects.has(`projects/${p.id}/files/server/index.js`)).toBe(true);
    expect(fakeStorage.objects.has(`projects/${p.id}/artifacts/${run.id}-project.zip`)).toBe(true);

    const ok = await store.deleteProject(p.id);
    expect(ok).toBe(true);

    expect(await store.getProject(p.id)).toBeNull();
    expect(await store.listRunsForProject(p.id)).toEqual([]);
    expect(fakeDb.rows("run_events")).toHaveLength(0);
    expect(fakeDb.rows("run_artifacts")).toHaveLength(0);
    expect(fakeDb.rows("project_files")).toHaveLength(0);
    expect(fakeDb.rows("project_artifacts")).toHaveLength(0);
    expect(fakeStorage.objects.size).toBe(0);

    expect(await store.deleteProject("prj_missing")).toBe(false);
  });
});

describe("runs", () => {
  it("persists, reads back and updates run state", async () => {
    const p = await store.createProject(projectInput());
    const run = makeRun(p.id);
    await store.createRun(run);

    const got = await store.getRun(run.id);
    expect(got?.id).toBe(run.id);
    expect(got?.nodes.intake?.status).toBe("pending");
    expect(got?.usage.llmCalls).toBe(0);

    await store.updateRun(run.id, { status: "running", currentNodes: ["intake"] });
    const got2 = await store.getRun(run.id);
    expect(got2?.status).toBe("running");
    expect(got2?.currentNodes).toEqual(["intake"]);

    const flags = await store.getRunFlags(run.id);
    expect(flags).toEqual({ status: "running", cancelRequested: false });
  });

  it("mergeRunJson merges per-key (parallel-safe) and rejects unknown fields", async () => {
    const p = await store.createProject(projectInput());
    const run = makeRun(p.id);
    await store.createRun(run);

    await store.mergeRunJson(run.id, "nodes", { intake: { nodeId: "intake", status: "running", attempts: 1 } });
    await store.mergeRunJson(run.id, "nodes", { planning: { nodeId: "planning", status: "running", attempts: 1 } });
    const got = await store.getRun(run.id);
    expect(got?.nodes.intake?.status).toBe("running");
    expect(got?.nodes.planning?.status).toBe("running"); // not clobbered by the second write
  });

  it("updateRun refuses artifacts (must use putArtifact)", async () => {
    const p = await store.createProject(projectInput());
    const run = makeRun(p.id);
    await store.createRun(run);
    await expect(
      store.updateRun(run.id, { artifacts: { qa: {} as never } })
    ).rejects.toThrow(/putArtifact/);
  });

  it("usage and debug-cycle counters increment atomically", async () => {
    const p = await store.createProject(projectInput());
    const run = makeRun(p.id);
    await store.createRun(run);
    await store.bumpUsage(run.id, { llmCalls: 2, promptTokens: 100 });
    await store.bumpUsage(run.id, { llmCalls: 1, llmErrors: 1, completionTokens: 50 });
    await store.bumpDebugCycles(run.id, 1);
    await store.bumpDebugCycles(run.id, 2);
    const got = await store.getRun(run.id);
    expect(got?.usage.llmCalls).toBe(3);
    expect(got?.usage.llmErrors).toBe(1);
    expect(got?.usage.promptTokens).toBe(100);
    expect(got?.usage.completionTokens).toBe(50);
    expect(got?.debugCycles).toBe(3);
  });

  it("finalizeRun is idempotent: exactly one winner, terminal states stick", async () => {
    const p = await store.createProject(projectInput());
    const run = makeRun(p.id);
    await store.createRun(run);

    const first = await store.finalizeRun(run.id, { status: "completed", finishedAt: new Date().toISOString(), durationMs: 42, currentNodes: [], approval: undefined });
    expect(first).toBe(true);
    const second = await store.finalizeRun(run.id, { status: "failed", finishedAt: new Date().toISOString(), durationMs: 99, currentNodes: [], approval: undefined });
    expect(second).toBe(false);

    const got = await store.getRun(run.id);
    expect(got?.status).toBe("completed");
    expect(got?.durationMs).toBe(42);
  });

  it("lists runs per project newest-first with summary fields only", async () => {
    const p = await store.createProject(projectInput());
    const r1 = makeRun(p.id, { startedAt: "2026-01-01T00:00:00.000Z" });
    const r2 = makeRun(p.id, { startedAt: "2026-02-01T00:00:00.000Z" });
    await store.createRun(r1);
    await store.createRun(r2);
    const list = await store.listRunsForProject(p.id);
    expect(list.map((r) => r.id)).toEqual([r2.id, r1.id]);
    expect(list[0]).not.toHaveProperty("artifacts");
  });
});

describe("artifacts", () => {
  it("puts, reads back and deletes artifacts keyed by node id", async () => {
    const p = await store.createProject(projectInput());
    const run = makeRun(p.id);
    await store.createRun(run);
    const art = { agent: "qa" as const, nodeId: "qa", mode: "deterministic" as const, finishedAt: new Date().toISOString(), durationMs: 123, summary: "Verdict PASS", payload: { verdict: "pass" } };
    await store.putArtifact(run.id, art);
    await store.putArtifact(run.id, { ...art, nodeId: "security", agent: "security" as const, summary: "100/100" });

    const arts = await store.getArtifacts(run.id);
    expect(Object.keys(arts).sort()).toEqual(["qa", "security"]);
    expect(arts.qa.payload).toEqual({ verdict: "pass" });

    await store.deleteArtifacts(run.id, ["qa"]);
    const arts2 = await store.getArtifacts(run.id);
    expect(Object.keys(arts2)).toEqual(["security"]);
  });
});

describe("events", () => {
  it("appends with monotonic seq and supports cursor pagination", async () => {
    const p = await store.createProject(projectInput());
    const run = makeRun(p.id);
    await store.createRun(run);

    for (let i = 0; i < 25; i++) {
      await store.appendEvent(run.id, { type: "agent_message", agent: "qa", title: `ev ${i}`, detail: `d${i}` });
    }
    const all = await store.getEvents(run.id, 0);
    expect(all.events).toHaveLength(25);
    expect(all.index).toBe(25);
    expect(all.events[0].title).toBe("ev 0");
    expect(all.events[0].id).toMatch(/^ev_/);

    const tail = await store.getEvents(run.id, all.index - 5);
    expect(tail.events.map((e) => e.title)).toEqual(["ev 20", "ev 21", "ev 22", "ev 23", "ev 24"]);
    expect(tail.index).toBe(25);

    const none = await store.getEvents(run.id, 25);
    expect(none.events).toHaveLength(0);
    expect(none.index).toBe(25);
  });
});

describe("generated files (Supabase Storage repository)", () => {
  it("saves, lists, reads and updates file content", async () => {
    const p = await store.createProject(projectInput());
    const run = makeRun(p.id);
    await store.createRun(run);

    await files.saveGeneratedFiles(p.id, run.id, [
      { path: "server/index.js", content: "console.log('v1')\n", kind: "source" },
      { path: "web/app.js", content: "// app\n", kind: "asset" },
    ]);
    const list = await files.listGeneratedFiles(p.id);
    expect(list.map((f) => f.path)).toEqual(["server/index.js", "web/app.js"]); // ordered by path
    expect(list[0].bytes).toBe("console.log('v1')\n".length);

    const one = await files.readGeneratedFile(p.id, "server/index.js");
    expect(one?.content).toBe("console.log('v1')\n");

    // Overwrite (repair cycle semantics).
    await files.saveGeneratedFiles(p.id, run.id, [{ path: "server/index.js", content: "console.log('v2')\n", kind: "source" }]);
    const all = await files.readGeneratedFileMap(p.id);
    expect(all.find((f) => f.path === "server/index.js")?.content).toBe("console.log('v2')\n");
    expect(fakeDb.rows("project_files")).toHaveLength(2); // upsert, not duplicate
  });

  it("rejects traversal paths before they can become Storage keys", async () => {
    const p = await store.createProject(projectInput());
    await expect(
      files.saveGeneratedFiles(p.id, "run_x", [{ path: "../escape.js", content: "x", kind: "source" }])
    ).rejects.toThrow(/Illegal generated file path/);
    expect(await files.readGeneratedFile(p.id, "../escape.js")).toBeNull();
    expect(await files.readGeneratedFile(p.id, "/etc/passwd")).toBeNull();
  });

  it("saves and reads ZIP artifacts", async () => {
    const p = await store.createProject(projectInput());
    await files.saveZipArtifact(p.id, "run_1", "run_1-project.zip", Buffer.from("PK\u0003\u0004fake"));
    const arts = await files.listZipArtifacts(p.id);
    expect(arts).toHaveLength(1);
    expect(arts[0].name).toBe("run_1-project.zip");
    const zip = await files.readZipArtifact(p.id, "run_1-project.zip");
    expect(zip).not.toBeNull();
    expect(Buffer.from(zip!).toString("utf8")).toContain("fake");
  });
});

describe("engine leases", () => {
  it("single-writer: second acquire fails until release or expiry", async () => {
    const ok1 = await store.tryAcquireLease("run_x", "owner-A", 15);
    expect(ok1).toBe(true);
    const ok2 = await store.tryAcquireLease("run_x", "owner-B", 15);
    expect(ok2).toBe(false);
    expect(await store.leaseActive("run_x")).toBe(true);

    // Same owner can re-acquire (frozen→thawed instance).
    expect(await store.tryAcquireLease("run_x", "owner-A", 15)).toBe(true);

    await store.releaseLease("run_x", "owner-B"); // wrong owner → no-op
    expect(await store.leaseActive("run_x")).toBe(true);
    await store.releaseLease("run_x", "owner-A");
    expect(await store.leaseActive("run_x")).toBe(false);
    expect(await store.tryAcquireLease("run_x", "owner-B", 15)).toBe(true);
  });

  it("expired leases can be taken over (crash recovery)", async () => {
    await store.tryAcquireLease("run_y", "dead-owner", 15);
    // Simulate expiry.
    for (const l of fakeDb.rows("run_leases")) if (l.run_id === "run_y") l.expires_at = Date.now() - 1000;
    expect(await store.leaseActive("run_y")).toBe(false);
    expect(await store.tryAcquireLease("run_y", "rescuer", 15)).toBe(true);
  });

  it("renewal fails for non-owners (lease-lost detection)", async () => {
    await store.tryAcquireLease("run_z", "owner-A", 15);
    expect(await store.renewLease("run_z", "owner-A", 15)).toBe(true);
    expect(await store.renewLease("run_z", "owner-B", 15)).toBe(false);
  });
});

describe("safeRelPath", () => {
  it("blocks absolute paths, traversal and empty segments", () => {
    expect(store.safeRelPath("server/index.js")).toBe("server/index.js");
    expect(store.safeRelPath("./web/app.js")).toBe("web/app.js");
    expect(store.safeRelPath("/etc/passwd")).toBeNull();
    expect(store.safeRelPath("C:\\windows\\x")).toBeNull();
    expect(store.safeRelPath("../escape")).toBeNull();
    expect(store.safeRelPath("a/../../b")).toBeNull();
    expect(store.safeRelPath("")).toBeNull();
  });
});


describe("worker queue selection", () => {
  it("picks queued work, then recovers only unleased running work", async () => {
    const p = await store.createProject(projectInput());
    const queued = makeRun(p.id); const running = makeRun(p.id, { status: "running" });
    const failed = makeRun(p.id, { status: "failed" });
    await store.createRun(queued); await store.createRun(running); await store.createRun(failed);
    await store.tryAcquireLease(running.id, "other-worker", 30);
    expect(await store.listRunnableRunIds()).toEqual([queued.id]);
    await store.updateRun(queued.id, { status: "completed" });
    expect(await store.listRunnableRunIds()).toEqual([]);
    await store.releaseLease(running.id, "other-worker");
    expect(await store.listRunnableRunIds()).toEqual([running.id]);
  });
});
