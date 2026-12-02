// ─────────────────────────────────────────────────────────────
// QA Agent — executes REAL checks against the generated project:
// syntax, unit tests, boot + CRUD smoke. No LLM interpretation is
// allowed to alter the verdict: the report is tool output, full stop.
//
// Files are loaded from Supabase and materialized into an ephemeral
// scratch dir; every check runs in real child processes there. The
// durable copy stays in Supabase — scratch is disposable by design.
// ─────────────────────────────────────────────────────────────
import path from "path";
import { runFullQa } from "../qa-runner";
import type { ProjectPlan, QaReport } from "../types";
import { requirePlan, type AgentContext, type NodeHandler, type NodeResult } from "./shared";

/** Build a minimal VALID payload for the primary entity (for the CRUD smoke). */
function samplePayloadFor(plan: ProjectPlan): { plural: string; payload: Record<string, unknown> } {
  const entity = plan.entities[0];
  const payload: Record<string, unknown> = {};
  for (const f of entity.fields) {
    if (!f.required) continue;
    if (f.type === "number") payload[f.name] = 10;
    else if (f.type === "date") payload[f.name] = "2024-01-15";
    else if (f.type === "enum") payload[f.name] = (f.enumValues ?? ["value"])[0];
    else if (f.type === "boolean") payload[f.name] = "true";
    else payload[f.name] = "QA smoke record";
  }
  return { plural: entity.plural, payload };
}

export const qaHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  const plan = requirePlan(ctx);

  const files = await ctx.loadFiles();
  const paths = new Set(files.map((f) => f.path));
  const required = ["package.json", path.join("server", "index.js"), path.join("web", "index.html")];
  const hasTests = files.some((f) => f.path.startsWith("tests/"));
  const missing = required.filter((rel) => !paths.has(rel)) ?? [];
  if (!hasTests) missing.push("tests/");
  if (missing.length > 0) {
    const report: QaReport = {
      verdict: "fail",
      checks: [{ name: "Structure validation", type: "structure", passed: false, detail: `Missing required paths in generated project: ${missing.join(", ")}` }],
      tests: { passed: 0, failed: 0, total: 0 },
      failures: [{ file: "/", message: "Generated project structure incomplete" }],
      generatedDir: `supabase://devforge/projects/${ctx.projectId}/files`,
      notes: ["Developer stage did not produce a complete project."],
    };
    ctx.emit("test_report", "QA verdict: FAIL — structure", report.checks[0].detail, { verdict: "fail" });
    return { payload: report, summary: "Structure validation failed — generated project incomplete.", mode: "deterministic" };
  }

  ctx.emit("agent_thinking", "QA executing real checks", "node --check on every file → node --test suite → boot server & CRUD smoke…");

  // Ephemeral scratch materialization — real processes, real checks.
  const dir = await ctx.scratchDir();
  const { plural, payload } = samplePayloadFor(plan);
  const report = await runFullQa(dir, {
    signal: ctx.signal,
    samplePayload: payload,
    plural,
    structureOk: true,
  });
  report.generatedDir = `supabase://devforge/projects/${ctx.projectId}/files`;

  const failedChecks = report.checks.filter((c) => !c.passed);
  ctx.emit(
    "test_report",
    `QA verdict: ${report.verdict.toUpperCase()}`,
    report.verdict === "pass"
      ? `All ${report.checks.length} checks green: syntax, ${report.tests.total} unit tests, boot + CRUD smoke.`
      : `${failedChecks.length} check(s) failed: ${failedChecks.map((c) => c.name).join("; ")}`,
    {
      verdict: report.verdict,
      tests: report.tests,
      checks: report.checks.map((c) => ({ name: c.name, passed: c.passed, detail: c.detail })),
    }
  );

  const summary =
    report.verdict === "pass"
      ? `Verdict PASS — ${report.tests.passed}/${report.tests.total} unit tests, syntax clean, server booted & CRUD verified (${Math.round((report.checks.reduce((s, c) => s + (c.durationMs ?? 0), 0)) / 1000)}s of real execution).`
      : `Verdict FAIL — ${failedChecks.map((c) => `${c.name}: ${c.detail?.slice(0, 120) ?? ""}`).join(" | ")}`;

  return { payload: report, summary, mode: "deterministic" };
};
