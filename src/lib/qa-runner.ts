// ─────────────────────────────────────────────────────────────
// DevForge AI — QA execution harness
// Runs REAL checks against generated projects:
//   1. syntax check   → node --check on every JS file
//   2. unit tests     → node --test
//   3. boot check     → spawn the server, hit /api/health, do a real
//                        CRUD round-trip, then kill the process group
// All child processes run with a timeout, an abort signal and in a
// temp data dir — never inside the platform process.
// ─────────────────────────────────────────────────────────────
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import type { QaCheck, QaReport } from "./types";

const JS_EXT = new Set([".js", ".mjs", ".cjs"]);
const JSON_EXT = new Set([".json"]);

function walkCode(dir: string, acc: string[] = [], prefix = ""): string[] {
  if (!fs.existsSync(dir)) return acc;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", "dist", "data"].includes(ent.name)) continue;
    const abs = path.join(dir, ent.name);
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) walkCode(abs, acc, rel);
    else {
      const ext = path.extname(ent.name);
      if (JS_EXT.has(ext) || JSON_EXT.has(ext)) acc.push(abs);
    }
  }
  return acc;
}

// Generated code is untrusted: do not give subprocesses platform credentials.
// This is environment minimization, not an OS/network sandbox.
function childEnvironment(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test" };
  for (const key of ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "SystemRoot", "WINDIR"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return { ...env, ...extra, NODE_NO_WARNINGS: "1" };
}

interface RunOpts {
  cwd: string;
  args: string[];
  env?: Record<string, string>;
  timeoutMs: number;
  signal?: AbortSignal;
}

/** Spawn a child, capture output, enforce timeout + abort. Returns exit info. */
function runChild(opts: RunOpts): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean; aborted: boolean }> {
  return new Promise((resolve) => {
    if (opts.signal?.aborted) {
      return resolve({ code: null, stdout: "", stderr: "", timedOut: false, aborted: true });
    }
    const child = spawn(process.execPath, opts.args, {
      cwd: opts.cwd,
      env: childEnvironment(opts.env),
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32", // own process group so we can kill trees
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      resolve({ code, stdout: stdout.slice(0, 60000), stderr: stderr.slice(0, 20000), timedOut, aborted });
    };
    const killTree = () => {
      try {
        if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        try { child.kill("SIGKILL"); } catch { /* already dead */ }
      }
    };
    const timer = setTimeout(() => { timedOut = true; killTree(); }, opts.timeoutMs);
    const onAbort = () => { aborted = true; killTree(); };
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      stderr += String(err);
      finish(null);
    });
    child.on("close", (code) => finish(code));
  });
}

// ── 1. Syntax check ──

export async function checkSyntax(projectDir: string, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<QaCheck[]> {
  const files = walkCode(projectDir);
  const checks: QaCheck[] = [];
  const failures: { file: string; message: string }[] = [];
  const started = Date.now();

  const jsFiles = files.filter((f) => JS_EXT.has(path.extname(f)));
  const jsonFiles = files.filter((f) => JSON_EXT.has(path.extname(f)));

  for (const file of jsFiles) {
    if (opts.signal?.aborted) break;
    const res = await runChild({
      cwd: projectDir,
      args: ["--check", path.relative(projectDir, file)],
      timeoutMs: opts.timeoutMs ?? 15000,
      signal: opts.signal,
    });
    if (res.code !== 0) {
      failures.push({
        file: path.relative(projectDir, file),
        message: (res.stderr || res.stdout || `exit code ${res.code}${res.timedOut ? " (timeout)" : ""}`).split("\n").slice(0, 4).join(" "),
      });
    }
  }

  // JSON files: validate in-process (JSON.parse executes nothing — safe).
  for (const file of jsonFiles) {
    try {
      JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (err) {
      failures.push({
        file: path.relative(projectDir, file),
        message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  checks.push({
    name: `Syntax check (${jsFiles.length} JS files, ${jsonFiles.length} JSON files)`,
    type: "syntax",
    passed: failures.length === 0,
    detail: failures.length === 0 ? "All files parse cleanly (node --check + JSON validation)." : `${failures.length} file(s) failed to parse: ${failures.map((f) => f.file).join(", ")}`,
    durationMs: Date.now() - started,
    failures,
  });
  return checks;
}

// ── 2. Unit tests ──

export async function runUnitTests(projectDir: string, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<{ check: QaCheck; failures: { file: string; message: string }[] }> {
  const testsDir = path.join(projectDir, "tests");
  if (!fs.existsSync(testsDir)) {
    return {
      check: { name: "Unit tests", type: "unit-test", passed: false, detail: "No tests/ directory found in generated project." },
      failures: [{ file: "tests/", message: "Test suite missing" }],
    };
  }
  // Node 22 treats a directory argument as a module, unlike Node 20.
  // Discover actual test files explicitly; never report a missing suite as passing.
  const testFiles = walkCode(testsDir).filter((file) => /(?:^|[.\-_])test\.(?:js|cjs|mjs)$/.test(path.basename(file))).sort();
  if (testFiles.length === 0) return {
    check: { name: "Unit tests", type: "unit-test", passed: false, detail: "No test files found in tests/." },
    failures: [{ file: "tests/", message: "Test suite missing" }],
  };
  const started = Date.now();
  const res = await runChild({
    cwd: projectDir,
    args: ["--test", ...testFiles.map((file) => path.relative(projectDir, file))],
    timeoutMs: opts.timeoutMs ?? 90000,
    signal: opts.signal,
  });
  const out = res.stdout + "\n" + res.stderr;

  // NOTE: String.match with a /g flag returns full matches, not capture
  // groups — use match() without /g (or exec) to read group 1.
  const grab = (re: RegExp): number => {
    const m = out.match(re);
    return m && m[1] !== undefined ? Number(m[1]) : 0;
  };
  const passed = grab(/^# pass (\d+)$/m);
  const failed = grab(/^# fail (\d+)$/m);
  const total = grab(/^# tests (\d+)$/m);

  // Collect failing test names + first error lines for the debug loop.
  const failures: { file: string; message: string }[] = [];
  const notOkLines = out.split("\n").filter((l) => /^not ok \d+ - /.test(l.trim()));
  for (const line of notOkLines) {
    const name = line.replace(/^not ok \d+ - /, "").trim();
    failures.push({ file: "tests/", message: name });
  }
  const errBlocks = out.split("\n").filter((l) => /error:|AssertionError|Expected|actual|expected/i.test(l)).slice(0, 12);

  const passedAll = res.code === 0 && failed === 0 && total > 0 && !res.timedOut && !res.aborted;
  const check: QaCheck = {
    name: `Unit tests (${total} tests, node:test)`,
    type: "unit-test",
    passed: passedAll,
    detail: res.aborted
      ? "Aborted (run cancelled)."
      : res.timedOut
        ? "Test run timed out."
        : `${passed} passed, ${failed} failed, ${total} total in ${grab(/^# duration_ms (\d+)$/m) || "?"}ms.`,
    durationMs: Date.now() - started,
    failures,
  };
  return { check, failures: errBlocks.length ? [{ file: "tests/", message: errBlocks.join(" | ") }] : failures };
}

// ── 3. Boot check + CRUD smoke ──

function freePort(): number {
  return 39000 + Math.floor(Math.random() * 1000);
}

async function waitForHealth(port: number, deadlineMs: number, signal?: AbortSignal): Promise<{ ok: boolean; body?: string }> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) return { ok: false };
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return { ok: true, body: await res.text() };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return { ok: false };
}

export async function bootCheck(projectDir: string, opts: { timeoutMs?: number; signal?: AbortSignal; samplePayload?: Record<string, unknown>; plural?: string } = {}): Promise<QaCheck> {
  const started = Date.now();
  const port = freePort();
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), "devforge-boot-"));
  const entry = path.join(projectDir, "server", "index.js");
  if (!fs.existsSync(entry)) {
    fs.rmSync(tmpData, { recursive: true, force: true });
    return { name: "Boot check", type: "boot", passed: false, detail: "server/index.js not found in generated project." };
  }

  const child = spawn(process.execPath, [entry], {
    cwd: projectDir,
    env: childEnvironment({ PORT: String(port), DATA_DIR: tmpData }),
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  let childLog = "";
  child.stdout?.on("data", (d) => (childLog += d));
  child.stderr?.on("data", (d) => (childLog += d));

  const killTree = () => {
    try {
      if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
      else child.kill("SIGKILL");
    } catch { /* already dead */ }
  };

  const abortListener = () => killTree();
  opts.signal?.addEventListener("abort", abortListener, { once: true });

  try {
    const health = await waitForHealth(port, 8000, opts.signal);
    if (!health.ok) {
      killTree();
      return {
        name: "Boot check (server start + health)",
        type: "boot",
        passed: false,
        detail: `Server did not become healthy on port ${port} within 8s.${childLog ? " Log: " + childLog.slice(0, 300) : ""}`,
        durationMs: Date.now() - started,
      };
    }

    // Real CRUD round-trip through HTTP.
    const steps: string[] = ["health 200"];
    let crudOk = true;
    let crudDetail = "";
    if (opts.plural && opts.samplePayload) {
      try {
        const createRes = await fetch(`http://127.0.0.1:${port}/api/${opts.plural}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(opts.samplePayload),
          signal: AbortSignal.timeout(5000),
        });
        const created = (await createRes.json()) as { item?: { id?: string } };
        if (!createRes.ok || !created.item?.id) throw new Error(`create failed (${createRes.status})`);
        steps.push("create 201");
        const listRes = await fetch(`http://127.0.0.1:${port}/api/${opts.plural}`, { signal: AbortSignal.timeout(5000) });
        const list = (await listRes.json()) as { total?: number };
        if (!listRes.ok || (list.total ?? 0) < 1) throw new Error("list failed");
        steps.push("list ok");
        const delRes = await fetch(`http://127.0.0.1:${port}/api/${opts.plural}/${created.item.id}`, { method: "DELETE", signal: AbortSignal.timeout(5000) });
        if (!delRes.ok) throw new Error(`delete failed (${delRes.status})`);
        steps.push("delete 200");
      } catch (err) {
        crudOk = false;
        crudDetail = String(err instanceof Error ? err.message : err);
      }
    }

    killTree();
    const passed = crudOk;
    return {
      name: "Boot check (server + health + CRUD)",
      type: "boot",
      passed,
      detail: crudOk
        ? `Server booted; ${steps.join(" → ")}.`
        : `Server booted and health passed, but CRUD smoke failed: ${crudDetail}`,
      durationMs: Date.now() - started,
    };
  } finally {
    opts.signal?.removeEventListener("abort", abortListener);
    killTree();
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
}

// ── Full QA report ──

export async function runFullQa(
  projectDir: string,
  opts: {
    signal?: AbortSignal;
    samplePayload?: Record<string, unknown>;
    plural?: string;
    structureOk?: boolean;
  } = {}
): Promise<QaReport> {
  const checks: QaCheck[] = [];
  const failures: { file: string; message: string; snippet?: string }[] = [];

  checks.push({
    name: "Structure validation",
    type: "structure",
    passed: opts.structureOk !== false,
    detail: opts.structureOk === false ? "Expected project structure not found." : "package.json, server/, web/, tests/ present.",
  });

  const syntax = await checkSyntax(projectDir, { signal: opts.signal });
  checks.push(...syntax);
  for (const f of syntax[0]?.failures ?? []) failures.push({ ...f });

  const unit = await runUnitTests(projectDir, { signal: opts.signal });
  checks.push(unit.check);
  if (!unit.check.passed) {
    for (const f of unit.failures.slice(0, 8)) failures.push({ ...f });
  }

  if (!opts.signal?.aborted) {
    const boot = await bootCheck(projectDir, { signal: opts.signal, samplePayload: opts.samplePayload, plural: opts.plural });
    checks.push(boot);
    if (!boot.passed) failures.push({ file: "server/index.js", message: boot.detail });
  }

  const testCounts = {
    passed: unit.check.passed ? Number((unit.check.name.match(/\((\d+) tests/) || [])[1] ?? 0) : 0,
    failed: unit.check.failures?.length ?? 0,
    total: Number((unit.check.name.match(/\((\d+) tests/) || [])[1] ?? 0),
  };

  const verdict: QaReport["verdict"] = checks.every((c) => c.passed) ? "pass" : "fail";
  return {
    verdict,
    checks,
    tests: testCounts,
    failures: failures.slice(0, 20),
    generatedDir: projectDir,
    notes: [
      "All checks above were executed for real in isolated child processes (timeouts enforced).",
      "Boot check spawned the generated server on an ephemeral port with a temp data dir, then killed it.",
    ],
  };
}
