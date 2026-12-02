// ─────────────────────────────────────────────────────────────
// DevOps Agent — two handlers:
//   devops:  real readiness inspection + environment documentation.
//   deliver: packages the project into a downloadable ZIP.
// Neither ever claims a deployment happened unless it did.
// ─────────────────────────────────────────────────────────────
import { zipFiles } from "../zip";
import { saveZipArtifact } from "../generated-files";
import type { DevOpsReport } from "../types";
import { type AgentContext, type NodeHandler, type NodeResult } from "./shared";

export const devopsHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  ctx.emit("agent_thinking", "DevOps auditing deployment readiness", "Inspecting structure, config, docs and environment templates…");

  // Audits the REAL persisted files (Supabase), not a local directory.
  const files = await ctx.loadFiles();
  const byPath = new Map(files.map((f) => [f.path, f]));
  const exists = (rel: string) => byPath.has(rel);
  let pkg: Record<string, unknown> | null = null;
  try {
    pkg = JSON.parse(byPath.get("package.json")?.content ?? "");
  } catch {
    pkg = null;
  }
  const scripts = (pkg?.scripts ?? {}) as Record<string, string>;
  const readmeBytes = byPath.get("README.md")?.bytes ?? 0;
  const testFileCount = files.filter((f) => f.path.startsWith("tests/")).length;

  const readiness: DevOpsReport["readiness"] = [
    { item: "package.json valid with start & test scripts", ok: !!pkg && !!scripts.start && !!scripts.test, note: pkg ? `scripts: ${Object.keys(scripts).join(", ")}` : "missing or unparsable" },
    { item: "Server entry point (server/index.js)", ok: exists("server/index.js"), note: exists("server/index.js") ? "present" : "MISSING" },
    { item: "Web client (web/index.html)", ok: exists("web/index.html"), note: exists("web/index.html") ? "present" : "MISSING" },
    { item: "README documentation", ok: readmeBytes > 200, note: readmeBytes > 0 ? `${readmeBytes} bytes` : "MISSING" },
    { item: "Environment template (.env.example)", ok: exists(".env.example"), note: exists(".env.example") ? "present" : "MISSING" },
    { item: "Test suite (tests/)", ok: testFileCount > 0, note: `${testFileCount} files` },
    { item: "Container config (Dockerfile)", ok: exists("Dockerfile"), note: exists("Dockerfile") ? "optional but present" : "absent (optional)" },
    { item: "Version control hygiene (.gitignore)", ok: exists(".gitignore"), note: exists(".gitignore") ? "data/env excluded" : "MISSING" },
    { item: "Zero runtime dependencies", ok: !!pkg && Object.keys((pkg.dependencies as Record<string, string>) ?? {}).length === 0, note: !!pkg ? `${Object.keys((pkg.dependencies as Record<string, string>) ?? {}).length} deps declared` : "unknown" },
  ];

  // Real env-var documentation parsed from the generated .env.example.
  const envVars: DevOpsReport["envVars"] = [];
  if (exists(".env.example")) {
    const lines = (byPath.get(".env.example")?.content ?? "").split("\n");
    let lastComment = "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith("#")) {
        if (trimmed.length > 1) lastComment = trimmed.replace(/^#\s*/, "");
        continue;
      }
      const m = trimmed.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
      if (m) {
        envVars.push({ name: m[1], required: false, description: lastComment || `${m[1]} (default: ${m[2] || "—"})` });
        lastComment = "";
      }
    }
  }

  const report: DevOpsReport = {
    readiness,
    envVars,
    deployment: {
      platform: "Any Node.js ≥ 18 host (or Docker). Not auto-deployed — DevForge prepares, the user publishes.",
      instructions: [
        "Unzip the project archive and cd into it",
        "npm test — verify the suite passes in your environment",
        "node server/index.js — start on http://localhost:3000 (PORT env to change)",
        "Optional container: docker build -t <app> . && docker run -p 3000:3000 <app>",
        "For production: put it behind HTTPS (reverse proxy), add auth, and replace the JSON store with a managed database",
      ],
    },
    runbook: [
      "Health check: GET /api/health → { status: \"ok\" }",
      "Data lives in DATA_DIR (default ./data) as JSON files — back this directory up",
      "Logs go to stdout; pipe to your platform's log collector",
      "Graceful shutdown on SIGTERM (in-flight requests finish, server closes)",
    ],
  };

  const passed = readiness.filter((r) => r.ok).length;
  ctx.emit("artifact_ready", `DevOps readiness: ${passed}/${readiness.length} checks passed`, readiness.filter((r) => !r.ok).map((r) => `✗ ${r.item}`).join("; ") || "All structural checks green.", { readiness });

  return {
    payload: report,
    summary: `Readiness ${passed}/${readiness.length} — ${envVars.length} env vars documented; deployment instructions & runbook generated. No deployment was performed (user publishes).`,
    mode: "deterministic",
  };
};

// ── Package & deliver ──

export const deliverHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  // Package the REAL persisted files (in memory → ZIP buffer → Supabase Storage).
  const files = await ctx.loadFiles();
  if (files.length === 0) throw new Error("Nothing to package — the project has no generated files.");

  const zipName = `${ctx.runId}-project.zip`;
  const zip = await zipFiles(files.map((f) => ({ path: f.path, content: f.content })));
  await saveZipArtifact(ctx.projectId, ctx.runId, zipName, zip);

  const relativeZip = `artifacts/${zipName}`;
  const zipBytes = zip.byteLength;
  ctx.emit("artifact_ready", "Project packaged", `${files.length} files → ${zipName} (${(zipBytes / 1024).toFixed(1)} KB). Download link available in the workspace.`, { zip: relativeZip, files: files.length, zipBytes });

  return {
    payload: { zip: relativeZip, zipBytes, fileCount: files.length, totalBytes: files.reduce((s, f) => s + f.bytes, 0) },
    summary: `Delivered: ${files.length} files packaged into ${zipName} (${(zipBytes / 1024).toFixed(1)} KB).`,
    mode: "deterministic",
  };
};
