// ── Generator tests: real file materialization + real syntax checks ──
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";

let root: string;
let generateProject: typeof import("../src/lib/generator").generateProject;
let materializeGenerated: typeof import("../src/lib/generator").materializeGenerated;
let patchGeneratedFile: typeof import("../src/lib/generator").patchGeneratedFile;
let heuristicPlan: typeof import("../src/lib/analyzer").heuristicPlan;
let scanProject: typeof import("../src/lib/security-scan").scanProject;

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "devforge-gen-test-"));
  const gen = await import("../src/lib/generator");
  generateProject = gen.generateProject;
  materializeGenerated = gen.materializeGenerated;
  patchGeneratedFile = gen.patchGeneratedFile;
  heuristicPlan = (await import("../src/lib/analyzer")).heuristicPlan;
  scanProject = (await import("../src/lib/security-scan")).scanProject;
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function generate(domainIdea: string, projectName = "Test App") {
  const plan = heuristicPlan(domainIdea, { name: projectName });
  const projectId = "gen-" + Math.random().toString(36).slice(2, 8);
  const outDir = path.join(root, "projects", projectId, "generated");
  fs.mkdirSync(outDir, { recursive: true });
  const result = generateProject({ plan, idea: domainIdea, outDir });
  return { plan, outDir, result };
}

describe("project generator", () => {
  it("materializes the full project structure", () => {
    const { outDir, result } = generate("Build a personal finance app to track expenses and budgets");
    for (const rel of [
      "package.json", "README.md", ".env.example", "Dockerfile",
      "server/index.js", "server/api.js", "server/store.js", "server/validate.js", "server/stats.js", "server/schema.js",
      "web/index.html", "web/app.css", "web/app.js",
      "tests/schema.test.js", "tests/store.test.js", "tests/stats.test.js", "tests/api.test.js",
      "docs/architecture.md", "docs/api.md",
    ]) {
      expect(fs.existsSync(path.join(outDir, rel)), `missing ${rel}`).toBe(true);
    }
    expect(result.files.length).toBe(21);
    expect(result.totalBytes).toBeGreaterThan(10000);
  });

  it("generates valid, self-consistent schema for finance domain", () => {
    const { outDir } = generate("Build a personal finance app to track expenses and budgets");
    const schemaPath = path.join(outDir, "server/schema.js");
    // Evaluate the generated schema module directly.
    const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8").replace(/^'use strict';[\s\S]*?module\.exports = /, "").replace(/;\s*$/, ""));
    expect(schema.domain).toBe("finance");
    expect(schema.entities.map((e: { plural: string }) => e.plural)).toContain("transactions");
  });

  it("every generated JS file passes node --check", () => {
    const { outDir, result } = generate("Build a task board with priorities and due dates");
    const jsFiles = result.files.filter((f) => f.path.endsWith(".js")).map((f) => f.path);
    expect(jsFiles.length).toBeGreaterThanOrEqual(10);
    for (const rel of jsFiles) {
      expect(() => execFileSync(process.execPath, ["--check", path.join(outDir, rel)], { stdio: "pipe" }), `syntax fail: ${rel}`).not.toThrow();
    }
  });

  it("generated test suite passes for real (node --test)", () => {
    const { outDir } = generate("Build a personal finance app to track expenses and budgets");
    const out = execFileSync(process.execPath, ["--test", "tests/"], { cwd: outDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_NO_WARNINGS: "1" } });
    expect(out).toMatch(/^# pass \d+$/m);
    expect(out).toMatch(/^# fail 0$/m);
    const pass = Number(out.match(/^# pass (\d+)$/m)?.[1] ?? 0);
    expect(pass).toBeGreaterThanOrEqual(15);
  }, 120000);

  it("generated server boots and serves health + CRUD for real", () => {
    const { outDir, plan } = generate("Build a personal finance app to track expenses and budgets");
    const { spawn } = require("child_process") as typeof import("child_process");
    const port = 39500 + Math.floor(Math.random() * 400);
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "devforge-boot-"));
    const child = spawn(process.execPath, ["server/index.js"], {
      cwd: outDir,
      env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, NODE_NO_WARNINGS: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    const cleanup = () => {
      try { if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL"); } catch { /* dead */ }
      fs.rmSync(dataDir, { recursive: true, force: true });
    };
    return (async () => {
      try {
        // Wait for health.
        let healthy = false;
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline && !healthy) {
          try {
            const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1200) });
            healthy = res.ok;
          } catch {
            await new Promise((r) => setTimeout(r, 250));
          }
        }
        expect(healthy, "server did not become healthy").toBe(true);

        // Real CRUD round-trip on the primary entity.
        const entity = plan.entities[0];
        const payload: Record<string, unknown> = {};
        for (const f of entity.fields) {
          if (!f.required) continue;
          if (f.type === "number") payload[f.name] = 7;
          else if (f.type === "date") payload[f.name] = "2024-03-01";
          else if (f.type === "enum") payload[f.name] = f.enumValues?.[0] ?? "x";
          else payload[f.name] = "integration test";
        }
        const createRes = await fetch(`http://127.0.0.1:${port}/api/${entity.plural}`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
        });
        expect(createRes.status).toBe(201);
        const created = (await createRes.json()) as { item: { id: string } };

        const listRes = await fetch(`http://127.0.0.1:${port}/api/${entity.plural}`);
        expect((await listRes.json()).total).toBe(1);

        const delRes = await fetch(`http://127.0.0.1:${port}/api/${entity.plural}/${created.item.id}`, { method: "DELETE" });
        expect(delRes.status).toBe(200);

        // Stats endpoint works.
        const statsRes = await fetch(`http://127.0.0.1:${port}/api/stats`);
        expect(statsRes.ok).toBe(true);

        // SPA shell served.
        const rootRes = await fetch(`http://127.0.0.1:${port}/`);
        expect(rootRes.ok).toBe(true);
        expect(await rootRes.text()).toContain("<!doctype html>");
      } finally {
        cleanup();
      }
    })();
  }, 60000);

  it("refuses path-traversal entries when materializing / patching", () => {
    const dir = path.join(root, "scratch-safe");
    expect(() =>
      materializeGenerated(dir, [{ path: "../evil.js", content: "x" }])
    ).toThrow();
    expect(() =>
      materializeGenerated(dir, [{ path: "a/../../evil.js", content: "x" }])
    ).toThrow();
    expect(patchGeneratedFile(dir, "../evil.js", "x")).toBe(false);
    expect(patchGeneratedFile(dir, "a/../../evil.js", "x")).toBe(false);
    // Legit nested path still works.
    expect(patchGeneratedFile(dir, "server/patched.js", "// ok\n")).toBe(true);
  });

  it("generated project passes the platform security scanner", () => {
    const { outDir } = generate("Build a personal finance app to track expenses and budgets");
    const report = scanProject(outDir);
    const issues = report.findings.filter((f) => f.severity !== "info");
    expect(issues.map((f) => `${f.file}:${f.line} ${f.rule} — ${f.description}`)).toEqual([]);
    expect(report.score).toBe(100);
  });
});
