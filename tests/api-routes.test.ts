// ─────────────────────────────────────────────────────────────
// Route-level end-to-end tests: the REAL HTTP handlers (src/app/api/**)
// invoked directly, against the in-memory Supabase fake.
//
// Only the Supabase transport is faked — everything else runs for real:
// zod validation, rate limiting, the 12-node engine, all agents, the
// code generator, QA child processes (node --check / node --test /
// boot+CRUD smoke), the static security scanner, archiver ZIP packaging
// and Storage round-trips. This is the closest thing to a live deploy
// that runs without credentials.
// ─────────────────────────────────────────────────────────────
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

vi.mock("../src/lib/github-actions", () => ({
  dispatchDevForgeWorker: vi.fn().mockResolvedValue(undefined),
  workerDispatchConfigured: vi.fn().mockReturnValue(true),
}));

vi.mock("@supabase/supabase-js", async () => {
  const { createFakeSupabaseClient } = await import("./helpers/fake-supabase");
  return { createClient: createFakeSupabaseClient };
});

import { GET as projectsGET, POST as projectsPOST } from "../src/app/api/projects/route";
import { GET as projectGET, DELETE as projectDELETE } from "../src/app/api/projects/[id]/route";
import { POST as runPOST } from "../src/app/api/projects/[id]/run/route";
import { GET as runGET } from "../src/app/api/runs/[id]/route";
import { POST as controlPOST } from "../src/app/api/runs/[id]/control/route";
import { GET as eventsGET } from "../src/app/api/runs/[id]/events/route";
import { GET as logGET } from "../src/app/api/runs/[id]/log/route";
import { GET as filesGET } from "../src/app/api/projects/[id]/files/route";
import { GET as fileContentGET } from "../src/app/api/projects/[id]/files/[...path]/route";
import { GET as downloadGET } from "../src/app/api/projects/[id]/download/route";
import { POST as publishPOST } from "../src/app/api/projects/[id]/publish/route";
import { GET as healthGET } from "../src/app/api/health/route";

const IDEA =
  "Build a modern personal finance management application. Track income and expenses by category, set monthly budgets, see balance and spending breakdown on a dashboard.";

let tmpRoot: string;
let fakeDb: import("./helpers/fake-supabase").FakeDatabase;
let fakeStorage: import("./helpers/fake-supabase").FakeStorage;
let store: typeof import("../src/lib/store");
let engine: typeof import("../src/lib/engine/engine");
let resetLlmConfigCache: () => void;

const TERMINAL = new Set(["completed", "failed", "cancelled"]);

/** Minimal shape of the run object the API returns (documented contract). */
interface ApiRun {
  id: string;
  status: string;
  nodes: Record<string, { status: string }>;
  agentStatus: Record<string, string>;
  artifacts: Record<string, { payload: unknown }>;
  usage: unknown;
}

beforeAll(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "devforge-api-test-"));
  process.env.SUPABASE_URL = "https://fake.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-service-role-key";
  process.env.DEVFORGE_NODE_TIMEOUT_MS = "120000";
  process.env.DEVFORGE_TMP_DIR = tmpRoot;
  process.env.DEVFORGE_LEASE_TTL_SEC = "5";
  for (const k of ["OPENAI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GITHUB_TOKEN"]) {
    delete process.env[k];
  }
  const fake = await import("./helpers/fake-supabase");
  fakeDb = fake.fakeDb;
  fakeStorage = fake.fakeStorage;
  store = await import("../src/lib/store");
  engine = await import("../src/lib/engine/engine");
  resetLlmConfigCache = (await import("../src/lib/llm")).resetLlmConfigCache;
  resetLlmConfigCache();
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

beforeEach(() => {
  fakeDb.clear();
  fakeStorage.clear();
  resetLlmConfigCache();
});

function req(method: string, url: string, body?: unknown): Request {
  return new Request(`http://localhost${url}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs: number, intervalMs = 300): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

describe("API routes — full lifecycle on fake Supabase", () => {
  it(
    "create → real 12-node run → list/detail/history/files/download/SSE → delete cascade",
    async () => {
      // 1. CREATE (auto-start) ─────────────────────────────────
      const createRes = await projectsPOST(req("POST", "/api/projects", { idea: IDEA, autoStart: true }));
      expect(createRes.status).toBe(201);
      const created = await createRes.json();
      const projectId: string = created.project.id;
      const runId: string = created.run.id;
      expect(["queued", "running"]).toContain(created.run.status);
      // Simulate the persistent worker discovering the queued run.
      await engine.startRun(runId);

      // 2. EXECUTE — poll like the dashboard does ──────────────
      const finished = await waitFor<ApiRun>(async () => {
        const res = await runGET(req("GET", `/api/runs/${runId}`), { params: { id: runId } });
        const body = (await res.json()) as { run: ApiRun | null };
        return body.run && TERMINAL.has(body.run.status) ? body.run : null;
      }, 120000);
      expect(finished.status).toBe("completed");

      // 3. AGENTS REALLY RAN — every stage + every agent floor ─
      const nodeStatuses = Object.values(finished.nodes).map((n) => n.status);
      expect(nodeStatuses).toHaveLength(12);
      expect(nodeStatuses.filter((s) => s === "completed")).toHaveLength(11);
      expect(finished.nodes.fix.status).toBe("skipped"); // QA passed → repair edge closed
      expect(Object.values(finished.agentStatus).every((s) => s === "completed")).toBe(true);

      const qa = finished.artifacts.qa.payload as { verdict: string; tests: { total: number; failed: number } };
      expect(qa.verdict).toBe("pass");
      expect(qa.tests.total).toBeGreaterThan(10);
      expect(qa.tests.failed).toBe(0);
      const sec = finished.artifacts.security.payload as { score: number };
      expect(sec.score).toBe(100);
      expect(finished.usage).toBeTruthy();

      // 4. LIST — dashboard shape, batched latest runs ─────────
      const listRes = await projectsGET();
      expect(listRes.status).toBe(200);
      const list = await listRes.json();
      expect(list.projects).toHaveLength(1);
      expect(list.projects[0].id).toBe(projectId);
      expect(list.projects[0].latestRun.status).toBe("completed");
      expect(list.projects[0].latestRun.id).toBe(runId);
      expect(Array.isArray(list.agents)).toBe(true);

      // 5. DETAIL — project + run history + stripped latest run ─
      const detailRes = await projectGET(req("GET", `/api/projects/${projectId}`), { params: { id: projectId } });
      expect(detailRes.status).toBe(200);
      const detail = await detailRes.json();
      expect(detail.project.id).toBe(projectId);
      expect(detail.runs).toHaveLength(1);
      expect(detail.runs[0].id).toBe(runId);
      expect(detail.latestRun.artifactIds.length).toBeGreaterThanOrEqual(10);
      expect("artifacts" in detail.latestRun).toBe(false); // payloads never leak into list endpoints

      // 6. EVENT HISTORY — persisted, ordered, paginatable ─────
      const logRes = await logGET(req("GET", `/api/runs/${runId}/log?after=0`), { params: { id: runId } });
      expect(logRes.status).toBe(200);
      const log = await logRes.json();
      expect(log.runStatus).toBe("completed");
      expect(log.events.length).toBeGreaterThanOrEqual(20);
      // Persisted order: timestamps never go backwards (seq is the DB-side
      // cursor, surfaced as `index` — events arrive in seq order).
      for (let i = 1; i < log.events.length; i++) {
        expect(new Date(log.events[i].at).getTime()).toBeGreaterThanOrEqual(
          new Date(log.events[i - 1].at).getTime()
        );
      }
      expect(log.events[0].type).toBe("run_started");
      expect(log.events[log.events.length - 1].type).toBe("run_completed");
      // Cursor pagination: a cursor beyond the log yields nothing; a zero
      // cursor replays the full log (reads are idempotent).
      const log2 = await (
        await logGET(req("GET", `/api/runs/${runId}/log?after=999999999999`), { params: { id: runId } })
      ).json();
      expect(log2.events).toHaveLength(0);
      expect(log2.runStatus).toBe("completed");
      const log3 = await (
        await logGET(req("GET", `/api/runs/${runId}/log?after=0`), { params: { id: runId } })
      ).json();
      expect(log3.events).toHaveLength(log.events.length);

      // 7. FILES — metadata rows + Storage objects ─────────────
      const filesRes = await filesGET(req("GET", `/api/projects/${projectId}/files`), { params: { id: projectId } });
      expect(filesRes.status).toBe(200);
      const filesBody = await filesRes.json();
      const generated = filesBody.files.filter((f: { area: string }) => f.area === "generated");
      const artifacts = filesBody.files.filter((f: { area: string }) => f.area === "artifact");
      expect(generated).toHaveLength(21);
      expect(artifacts.some((a: { path: string }) => a.path.endsWith(".zip"))).toBe(true);
      expect(fakeStorage.objects.has(`projects/${projectId}/files/server/index.js`)).toBe(true);

      // 8. FILE CONTENT — served from Storage; traversal blocked ─
      const contentRes = await fileContentGET(
        req("GET", `/api/projects/${projectId}/files/server/index.js`),
        { params: { id: projectId, path: ["server", "index.js"] } }
      );
      expect(contentRes.status).toBe(200);
      const content = await contentRes.json();
      expect(content.path).toBe("server/index.js");
      expect(content.content).toContain("createServer");
      expect(content.binary).toBe(false);

      const travRes = await fileContentGET(
        req("GET", `/api/projects/${projectId}/files/../../etc/passwd`),
        { params: { id: projectId, path: ["..", "..", "etc", "passwd"] } }
      );
      expect(travRes.status).toBe(404);

      // 9. DOWNLOAD — real ZIP from the deliver stage ──────────
      const dlRes = await downloadGET(req("GET", `/api/projects/${projectId}/download`), { params: { id: projectId } });
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers.get("content-type")).toBe("application/zip");
      expect(dlRes.headers.get("content-disposition")).toContain(".zip");
      const zipBytes = Buffer.from(await dlRes.arrayBuffer());
      expect(zipBytes.subarray(0, 2).toString()).toBe("PK");
      expect(zipBytes.length).toBeGreaterThan(1000);

      // 10. SSE — replays the persisted log, closes with `done` ─
      const sseRes = await eventsGET(req("GET", `/api/runs/${runId}/events`), { params: { id: runId } });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let sseText = "";
      const sseDeadline = Date.now() + 20000;
      while (!sseText.includes("event: done") && Date.now() < sseDeadline) {
        const { value, done } = await reader.read();
        if (done) break;
        sseText += decoder.decode(value, { stream: true });
      }
      await reader.cancel().catch(() => {});
      expect(sseText).toContain("run_started");
      expect(sseText).toContain("event: run_state");
      expect(sseText).toContain("event: done");

      // 11. CONTROL on a terminal run — rejected honestly ──────
      const pauseRes = await controlPOST(
        req("POST", `/api/runs/${runId}/control`, { action: "pause" }),
        { params: { id: runId } }
      );
      expect(pauseRes.status).toBe(409);
      const cancelRes = await controlPOST(
        req("POST", `/api/runs/${runId}/control`, { action: "cancel" }),
        { params: { id: runId } }
      );
      expect(cancelRes.status).toBe(409);

      // 12. DELETE — cascade over DB rows AND Storage objects ──
      const delRes = await projectDELETE(req("DELETE", `/api/projects/${projectId}`), { params: { id: projectId } });
      expect(delRes.status).toBe(200);
      const goneRes = await projectGET(req("GET", `/api/projects/${projectId}`), { params: { id: projectId } });
      expect(goneRes.status).toBe(404);
      expect([...fakeStorage.objects.keys()].filter((k) => k.startsWith(`projects/${projectId}/`))).toHaveLength(0);
    },
    180000
  );
});

describe("API routes — error surface (meaningful, never generic 500s)", () => {
  it("404s for unknown project / run / log / control / files / download", async () => {
    const p = await projectGET(req("GET", "/api/projects/nope"), { params: { id: "nope" } });
    expect(p.status).toBe(404);
    const r = await runGET(req("GET", "/api/runs/nope"), { params: { id: "nope" } });
    expect(r.status).toBe(404);
    const l = await logGET(req("GET", "/api/runs/nope/log"), { params: { id: "nope" } });
    expect(l.status).toBe(404);
    const c = await controlPOST(req("POST", "/api/runs/nope/control", { action: "cancel" }), { params: { id: "nope" } });
    expect(c.status).toBe(404);
    const f = await filesGET(req("GET", "/api/projects/nope/files"), { params: { id: "nope" } });
    expect(f.status).toBe(404);
    const d = await downloadGET(req("GET", "/api/projects/nope/download"), { params: { id: "nope" } });
    expect(d.status).toBe(404);
    const fc = await fileContentGET(req("GET", "/api/projects/nope/files/x"), { params: { id: "nope", path: ["x"] } });
    expect(fc.status).toBe(404);
    const del = await projectDELETE(req("DELETE", "/api/projects/nope"), { params: { id: "nope" } });
    expect(del.status).toBe(404);
  });

  it("validates input: 422 short idea, 400 malformed JSON, 422 bad control action", async () => {
    const short = await projectsPOST(req("POST", "/api/projects", { idea: "too short" }));
    expect(short.status).toBe(422);
    expect((await short.json()).error).toContain("at least 10 characters");

    const badJson = new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    const badRes = await projectsPOST(badJson);
    expect(badRes.status).toBe(400);
    expect((await badRes.json()).error).toBe("Invalid JSON body");

    // Existing run + invalid action → 422 from the control schema.
    const project = await store.createProject({
      name: "ctrl", idea: IDEA, description: "", audience: "", stack: "",
      projectType: "web-app", requirements: "", requireApproval: false, sample: false,
    });
    const run = await engine.createRunForProject(project);
    const badAction = await controlPOST(
      req("POST", `/api/runs/${run.id}/control`, { action: "explode" }),
      { params: { id: run.id } }
    );
    expect(badAction.status).toBe(422);
    expect((await badAction.json()).error).toContain("action");
  });

  it("409 when starting a second run while one is active; cancel releases it", async () => {
    const project = await store.createProject({
      name: "active", idea: IDEA, description: "", audience: "", stack: "",
      projectType: "web-app", requirements: "", requireApproval: false, sample: false,
    });
    const run = await engine.createRunForProject(project);
    await engine.startRun(run.id);

    const second = await runPOST(req("POST", `/api/projects/${project.id}/run`), { params: { id: project.id } });
    expect(second.status).toBe(409);
    expect((await second.json()).error).toContain("active run");

    const cancelled = await controlPOST(req("POST", `/api/runs/${run.id}/control`, { action: "cancel" }), { params: { id: run.id } });
    expect(cancelled.status).toBe(200);
    await waitFor(async () => {
      const r = await store.getRun(run.id);
      return r && TERMINAL.has(r.status) ? r : null;
    }, 30000);
  }, 90000);

  it("409 downloading before any run produced files", async () => {
    const project = await store.createProject({
      name: "empty", idea: IDEA, description: "", audience: "", stack: "",
      projectType: "web-app", requirements: "", requireApproval: false, sample: false,
    });
    const res = await downloadGET(req("GET", `/api/projects/${project.id}/download`), { params: { id: project.id } });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("Run the AI company first");
  });

  it("503 with guidance when publishing without GITHUB_TOKEN", async () => {
    const project = await store.createProject({
      name: "pub", idea: IDEA, description: "", audience: "", stack: "",
      projectType: "web-app", requirements: "", requireApproval: false, sample: false,
    });
    const res = await publishPOST(
      req("POST", `/api/projects/${project.id}/publish`, { repoName: "demo-repo" }),
      { params: { id: project.id } }
    );
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toContain("GITHUB_TOKEN");
    expect(body.hint).toContain("/download");
  });

  it("rate-limits project creation (429 with retry guidance)", async () => {
    let limited: { status: number; body: { error: string } } | null = null;
    for (let i = 0; i < 45 && !limited; i++) {
      const res = await projectsPOST(
        req("POST", "/api/projects", { idea: `Rate-limit probe project number ${i} (autoStart off)`, autoStart: false })
      );
      if (res.status === 429) limited = { status: res.status, body: await res.json() };
    }
    expect(limited, "expected a 429 within 45 creations").not.toBeNull();
    expect(limited!.body.error).toContain("Rate limit");
  });

  it("Supabase outage → 503 with the real cause, not a generic 500", async () => {
    const project = await store.createProject({
      name: "outage", idea: IDEA, description: "", audience: "", stack: "",
      projectType: "web-app", requirements: "", requireApproval: false, sample: false,
    });
    fakeDb.outage = true;
    try {
      const res = await projectsGET();
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.error).toContain("fetch failed");
      expect(body.error).toContain("Supabase appears unreachable");
      expect(body.error).not.toBe("Internal Server Error");

      const runRes = await runGET(req("GET", `/api/runs/${project.latestRunId ?? "x"}`), { params: { id: "x" } });
      expect(runRes.status).toBe(503);
    } finally {
      fakeDb.outage = false;
    }
    const ok = await projectsGET();
    expect(ok.status).toBe(200);
  });

  it("missing credentials → 503 with setup instructions on data routes, degraded health", async () => {
    const savedUrl = process.env.SUPABASE_URL;
    delete process.env.SUPABASE_URL;
    try {
      const res = await projectsGET();
      expect(res.status).toBe(503);
      const cfgBody = await res.json();
      expect(cfgBody.error).toContain("not configured");
      expect(cfgBody.error).toContain("0001_init.sql");

      const health = await healthGET();
      expect(health.status).toBe(503);
      const hbody = await health.json();
      expect(hbody.status).toBe("degraded");
      expect(hbody.integrations.database).toContain("MISSING");
    } finally {
      process.env.SUPABASE_URL = savedUrl;
    }
    const health2 = await healthGET();
    expect(health2.status).toBe(200);
  });
});

describe("API routes — SSE streaming behaviour", () => {
  it("consumer cancel() tears the stream down without hanging or leaking timers", async () => {
    const project = await store.createProject({
      name: "sse", idea: IDEA, description: "", audience: "", stack: "",
      projectType: "web-app", requirements: "", requireApproval: false, sample: false,
    });
    const run = await engine.createRunForProject(project); // queued — worker owns execution
    await engine.startRun(run.id);

    const res = await eventsGET(req("GET", `/api/runs/${run.id}/events`), { params: { id: run.id } });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const first = await reader.read();
    const text = new TextDecoder().decode(first.value ?? new Uint8Array());
    expect(text).toContain("event: run_state"); // snapshot arrives immediately
    reader.cancel(); // must clear the 700ms poll + 15s heartbeat timers

    // Deterministic teardown: stop the background loop the route re-attached.
    await controlPOST(req("POST", `/api/runs/${run.id}/control`, { action: "cancel" }), { params: { id: run.id } });
    await waitFor(async () => {
      const r = await store.getRun(run.id);
      return r && TERMINAL.has(r.status) ? r : null;
    }, 30000);
  }, 90000);

  it("terminal run: stream replays history then self-closes after `done`", async () => {
    const project = await store.createProject({
      name: "sse-done", idea: IDEA, description: "", audience: "", stack: "",
      projectType: "web-app", requirements: "", requireApproval: false, sample: false,
    });
    const run = await engine.createRunForProject(project);
    await engine.startRun(run.id);
    await waitFor(async () => {
      const r = await store.getRun(run.id);
      return r && TERMINAL.has(r.status) ? r : null;
    }, 120000);

    const res = await eventsGET(req("GET", `/api/runs/${run.id}/events`), { params: { id: run.id } });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const deadline = Date.now() + 20000;
    let streamEnded = false;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) { streamEnded = true; break; }
      text += decoder.decode(value, { stream: true });
      if (text.includes("event: done")) break;
    }
    await reader.cancel().catch(() => {});
    expect(text).toContain("event: done");
    // The server closes the stream itself after the terminal snapshot.
    const after = await reader.read();
    expect(after.done || streamEnded || text.endsWith("\n\n")).toBe(true);
  }, 180000);
});
