#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// DevForge AI — deployment smoke test (zero dependencies).
//
// Verifies a LIVE deployment end-to-end:
//   1. GET  /api/health              → Supabase reachable + worker configured
//   2. POST /api/projects            → demo project + autoStart run
//   3. GET  /api/runs/[id]           → poll until terminal
//   4. GET  /api/projects/[id]/files → 21 generated files + ZIP artifact
//   5. GET  /api/projects/[id]/download → real ZIP bytes (PK magic)
//   6. DELETE /api/projects/[id]     → cleanup
//
// Usage:  node scripts/smoke-test.mjs [BASE_URL]
//         (default http://localhost:3000 — works against
//          `vercel dev`, `npm start`, or your deployed URL)
// ─────────────────────────────────────────────────────────────
const BASE = (process.argv[2] || process.env.SMOKE_BASE_URL || "http://localhost:3000").replace(/\/$/, "");

let passed = 0;
let failed = 0;
const t0 = Date.now();

function ok(name, cond, extra = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}${extra ? " — " + extra : ""}`);
  } else {
    failed++;
    console.log(`  ✗ ${name}${extra ? " — " + extra : ""}`);
  }
}

async function json(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

console.log(`DevForge AI smoke test → ${BASE}\n`);

// 1. Health
{
  const res = await fetch(`${BASE}/api/health`);
  const body = await json(res);
  ok("GET /api/health → 200", res.status === 200, `status ${res.status}`);
  ok("database: supabase configured", body?.integrations?.database?.includes("configured"), body?.integrations?.database ?? "missing");
  ok("engine reports a mode", !!body?.engine?.mode, body?.engine?.mode);
  ok("worker dispatch configured", body?.integrations?.worker === "configured", body?.integrations?.worker ?? "missing");
}

// 2. Create project (demo idea, auto-start)
let projectId = null;
let runId = null;
{
  const res = await fetch(`${BASE}/api/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      idea:
        "Build a modern personal finance management application. Track income and expenses by category, set monthly budgets, see balance and spending breakdown on a dashboard.",
      name: `Smoke ${Date.now()}`,
      projectType: "web-app",
      autoStart: true,
    }),
  });
  const body = await json(res);
  ok("POST /api/projects → 201", res.status === 201, `status ${res.status}`);
  projectId = body?.project?.id ?? null;
  runId = body?.run?.id ?? null;
  ok("project + run created", !!projectId && !!runId, `project=${projectId} run=${runId}`);
}

// 3. Poll the run to a terminal state
if (runId) {
  const deadline = Date.now() + 20 * 60_000;
  let run = null;
  while (Date.now() < deadline) {
    const res = await fetch(`${BASE}/api/runs/${runId}`);
    run = (await json(res))?.run;
    if (run && ["completed", "failed", "cancelled"].includes(run.status)) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  ok("run reached terminal state", !!run && ["completed", "failed", "cancelled"].includes(run.status), `status=${run?.status} in ${secs}s`);
  if (run?.status === "failed") {
    const bad = Object.values(run.nodes ?? {}).filter((n) => n.status === "failed");
    for (const n of bad) console.log(`    failed node: ${n.nodeId} — ${n.error}`);
  }
  ok("run status = completed", run?.status === "completed");
  const qa = run?.artifacts?.qa?.payload;
  ok("QA verdict pass with real tests", qa?.verdict === "pass" && qa?.tests?.total > 10, qa ? `${qa.tests.passed}/${qa.tests.total} tests` : "no qa artifact");
  const sec = run?.artifacts?.security?.payload;
  ok("security report present", typeof sec?.score === "number", `score ${sec?.score}`);
} else {
  ok("run available", false, "no runId from step 2");
}

// 4. Files + artifacts via Supabase-backed API
if (projectId) {
  const res = await fetch(`${BASE}/api/projects/${projectId}/files`);
  const body = await json(res);
  const generated = (body?.files ?? []).filter((f) => f.area === "generated");
  const artifacts = (body?.files ?? []).filter((f) => f.area === "artifact");
  ok("GET files → 21 generated files", generated.length === 21, `${generated.length} files`);
  ok("ZIP artifact listed", artifacts.some((a) => a.path.endsWith(".zip")), artifacts.map((a) => a.path).join(", "));

  // 5. Download the ZIP
  const dl = await fetch(`${BASE}/api/projects/${projectId}/download`);
  const buf = Buffer.from(await dl.arrayBuffer());
  ok("GET download → 200 zip", dl.status === 200 && dl.headers.get("content-type") === "application/zip", `${buf.length} bytes`);
  ok("ZIP has PK magic bytes", buf.subarray(0, 2).toString() === "PK");

  // File content endpoint (reads from Storage)
  const fc = await fetch(`${BASE}/api/projects/${projectId}/files/server/index.js`);
  const fcBody = await json(fc);
  ok("file content served from Storage", fc.status === 200 && !!fcBody?.content?.length, `${fcBody?.bytes ?? 0} bytes`);

  // 6. Cleanup
  const del = await fetch(`${BASE}/api/projects/${projectId}`, { method: "DELETE" });
  ok("DELETE project → 200 (cascade cleanup)", del.status === 200);
}

console.log(`\n${passed} passed, ${failed} failed (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
process.exit(failed === 0 ? 0 : 1);
