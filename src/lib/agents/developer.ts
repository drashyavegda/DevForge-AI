// ─────────────────────────────────────────────────────────────
// Developer Agent — two handlers:
//   develop: materializes the REAL project (files on disk) from the
//            validated plan + architecture + design, then self-checks
//            syntax. LLM mode refines the plan upstream; the
//            materialization engine is deterministic & verified.
//   fix:     repair cycle — consumes REAL QA failures, asks the LLM
//            for targeted patches, applies them to the workspace.
// ─────────────────────────────────────────────────────────────
import { z } from "zod";
import { generateFiles } from "../generator";
import { checkSyntax } from "../qa-runner";
import type { GeneratedFileContent } from "../types";
import { FIX_SYSTEM } from "../prompts";
import { llmOrFallback, requirePlan, truncate, type AgentContext, type NodeHandler, type NodeResult } from "./shared";

const DevelopSchema = z.object({
  files: z.array(z.object({ path: z.string(), bytes: z.number(), kind: z.string() })).min(1).max(200),
  totalBytes: z.number(),
  appName: z.string(),
  slug: z.string(),
  entryPoint: z.string(),
  selfCheck: z.object({ ok: z.boolean(), detail: z.string() }),
  notes: z.array(z.string()).default([]),
});

export const developHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  const plan = requirePlan(ctx);
  const architecture = ctx.artifacts.architecture?.payload as { stack?: Record<string, string>; decisions?: { decision: string; rationale: string }[] } | undefined;
  const design = ctx.artifacts.design?.payload as { designSystem?: { style?: string } } | undefined;

  const archSummary = architecture
    ? `## Stack\n${Object.entries(architecture.stack ?? {}).map(([k, v]) => `- **${k}**: ${v}`).join("\n")}\n\n## Decisions\n${(architecture.decisions ?? []).map((d) => `- **${d.decision}** — ${d.rationale}`).join("\n")}`
    : undefined;

  ctx.emit("agent_thinking", "Developer generating the project", `Materializing ${plan.appName}: ${plan.entities.length} entities, ${plan.features.length} features…`);

  // PURE generation → persist the REAL files to Supabase (Storage bytes + metadata).
  const gen = generateFiles({
    plan,
    idea: ctx.idea,
    architectureSummary: archSummary,
    mode: ctx.artifacts.intake?.mode ?? "deterministic",
  });
  await ctx.saveFiles(gen.files.map((f) => ({ path: f.path, content: f.content, kind: f.kind })));

  const result = {
    files: gen.files.map(({ path: p, bytes, kind }) => ({ path: p, bytes, kind })),
    totalBytes: gen.files.reduce((s, f) => s + f.bytes, 0),
    appName: gen.appName,
    slug: gen.slug,
  };

  // Self-check: the developer validates its own output BEFORE QA sees it.
  // An ephemeral scratch copy is materialized and node --check runs for real.
  const dir = await ctx.scratchDir();
  const syntax = await checkSyntax(dir, { signal: ctx.signal });
  const syntaxFailures = syntax[0]?.failures ?? [];
  if (syntaxFailures.length > 0) {
    throw new Error(`Generated code failed its own syntax check: ${syntaxFailures.map((f) => f.file).join(", ")} — ${truncate(syntaxFailures[0].message, 200)}`);
  }

  const testFiles = result.files.filter((f) => f.kind === "test").length;
  const notes = [
    `Materialized with the DevForge verified generator (deterministic from the validated plan).`,
    `Self-check: node --check passed on all ${result.files.filter((f) => f.path.endsWith(".js")).length} JS files.`,
    design?.designSystem?.style ? `UI style target: ${design.designSystem.style}` : "",
  ].filter(Boolean);

  const payload = {
    ...result,
    entryPoint: "server/index.js",
    selfCheck: { ok: true, detail: `node --check passed on ${result.files.length} files` },
    notes,
  };

  ctx.emit(
    "files_generated",
    `${result.files.length} files written (${(result.totalBytes / 1024).toFixed(1)} KB)`,
    `Backend API + SPA + ${testFiles} test files + docs. Entry: server/index.js`,
    { count: result.files.length, bytes: result.totalBytes, sample: result.files.slice(0, 8).map((f) => f.path) }
  );

  return {
    payload,
    summary: `Generated ${result.files.length} real files (${(result.totalBytes / 1024).toFixed(1)} KB): zero-dependency backend, schema-driven SPA, ${testFiles} test files, full docs. Syntax self-check passed.`,
    mode: "deterministic",
  };
};

// ── Repair cycle ──

const FixSchema = z.object({
  explanation: z.string().min(5).max(1200),
  patches: z.array(z.object({ path: z.string().min(1).max(200), content: z.string().min(1).max(200000) })).min(1).max(8),
});

export const fixHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  const qa = ctx.artifacts.qa?.payload as { verdict?: string; failures?: { file: string; message: string }[]; checks?: { name: string; passed: boolean; detail?: string }[] } | undefined;
  if (!qa || qa.verdict === "pass") {
    return { payload: { explanation: "No failures to repair.", patches: [] }, summary: "QA reported no failures — nothing to repair.", mode: "deterministic" };
  }

  // Gather real failure context: failed checks + the most relevant source files.
  const failedChecks = (qa.checks ?? []).filter((c) => !c.passed);
  const failureText = failedChecks
    .map((c) => `CHECK FAILED — ${c.name}: ${c.detail ?? ""}\n${(qa.failures ?? []).map((f) => `- ${f.file}: ${truncate(f.message, 400)}`).join("\n")}`)
    .join("\n\n")
    .slice(0, 6000);

  const currentFiles = await ctx.loadFiles();
  const relevantFiles = collectRelevantFiles(currentFiles, qa.failures ?? []);
  const filesText = relevantFiles
    .map((f) => `--- FILE: ${f.path} ---\n${truncate(f.content, 7000)}`)
    .join("\n\n")
    .slice(0, 40000);

  ctx.emit("agent_thinking", "Developer analyzing QA failures", `${failedChecks.length} failed check(s); inspecting ${relevantFiles.length} source file(s)…`);

  const res = await llmOrFallback(ctx, {
    system: FIX_SYSTEM,
    user: `QA failures:\n${failureText}\n\nRelevant source files:\n${filesText}`,
    schema: FixSchema,
    fallback: () => ({
      explanation: "Semantic repair requires a configured LLM provider. The QA failures are recorded verbatim in the run report; fix them manually or configure an API key and re-run.",
      patches: [],
    }),
    fallbackNote: false,
  });

  const fix = res.payload as z.infer<typeof FixSchema>;

  // Apply patches to the in-memory file set (existing files only), then
  // persist the updated set to Supabase and re-materialize scratch.
  const byPath = new Map(currentFiles.map((f) => [f.path, f]));
  const applied: string[] = [];
  for (const patch of fix.patches) {
    const clean = patch.path.replace(/^[/\\]+/, "");
    if (clean.split("/").some((seg) => seg === ".." || seg === "")) continue;
    const existing = byPath.get(clean);
    if (!existing) {
      ctx.emit("agent_message", "Patch rejected", `File does not exist in the project: ${clean} (repairs may only modify existing files).`);
      continue;
    }
    existing.content = patch.content;
    existing.bytes = Buffer.byteLength(patch.content, "utf8");
    applied.push(clean);
  }

  if (applied.length === 0) {
    return {
      payload: { explanation: fix.explanation, patches: [] },
      summary: `Repair produced no applicable patches. Explanation: ${truncate(fix.explanation, 160)}`,
      mode: res.mode,
    };
  }

  await ctx.saveFiles(currentFiles.map((f) => ({ path: f.path, content: f.content, kind: f.kind })));

  // Re-validate syntax of patched files immediately (real check, real process).
  const dir = await ctx.scratchDir();
  const recheck = await checkSyntax(dir, { signal: ctx.signal });
  const recheckOk = (recheck[0]?.failures ?? []).length === 0;

  ctx.emit("debug_cycle", `Repair applied to ${applied.length} file(s)`, `${fix.explanation.slice(0, 400)}${recheckOk ? "" : " WARNING: patched files still fail syntax check."}`, {
    filesChanged: applied,
    explanation: fix.explanation,
    syntaxRecheckOk: recheckOk,
  });

  return {
    payload: { explanation: fix.explanation, filesChanged: applied, syntaxRecheckOk: recheckOk },
    summary: `Patched ${applied.length} file(s): ${applied.join(", ")}. QA will re-run next.`,
    mode: res.mode,
  };
};

function collectRelevantFiles(files: GeneratedFileContent[], failures: { file: string; message: string }[]): GeneratedFileContent[] {
  const wanted = new Set<string>([
    "server/validate.js",
    "server/stats.js",
    "server/schema.js",
    "server/api.js",
    "server/store.js",
  ]);
  for (const f of failures) {
    const clean = f.file.replace(/^[/\\]+/, "");
    if (clean && !clean.endsWith("/")) wanted.add(clean);
  }
  // Always include test files (they define expectations).
  for (const f of files) if (f.path.startsWith("tests/") && f.path.endsWith(".js")) wanted.add(f.path);
  const out: GeneratedFileContent[] = [];
  for (const rel of [...wanted].slice(0, 12)) {
    const f = files.find((x) => x.path === rel);
    if (f && f.bytes < 200000) out.push(f);
  }
  return out;
}
