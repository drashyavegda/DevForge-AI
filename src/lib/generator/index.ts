// ─────────────────────────────────────────────────────────────
// DevForge AI — project generator
// Materializes a ProjectPlan into a REAL, runnable full-stack app:
// zero-dependency Node backend + vanilla-JS SPA + node:test suite.
// Everything produced here is executed for real by the QA agent.
//
// Storage model: generation is PURE (returns file contents in
// memory). The platform persists them to Supabase (generated-files.ts)
// and materializes an ephemeral scratch copy (scratch.ts) wherever a
// real directory is required (node --check / node --test / boot smoke).
// ─────────────────────────────────────────────────────────────
import fs from "fs";
import path from "path";
import type { ProjectPlan } from "../types";
import {
  schemaModule, packageJson, envExample, gitignore, dockerignore, dockerfile,
  storeJs, validateJs, statsJs, statsImpl, statsTestsImpl, apiJs, indexJs,
} from "./templates-server";
import { webIndexHtml, webCss, webAppJs } from "./templates-web";
import { testsValidate, testsStore, testsStats, testsApi } from "./templates-tests";
import { readmeMd, architectureDocMd, apiDocMd } from "./templates-docs";

export type FileKind = "source" | "test" | "doc" | "config" | "asset";

export interface GeneratedFile {
  path: string;
  bytes: number;
  kind: FileKind;
}

export interface GeneratedContentFile extends GeneratedFile {
  content: string;
}

export interface GenerateFilesInput {
  plan: ProjectPlan;
  idea: string;
  architectureSummary?: string;
  generatedAt?: string;
  mode?: string;
}

export interface GenerateResult {
  files: GeneratedFile[];
  totalBytes: number;
  appName: string;
  slug: string;
}

function kindOf(rel: string): FileKind {
  if (rel.startsWith("tests/")) return "test";
  if (rel.startsWith("docs/") || rel.endsWith(".md")) return "doc";
  if (rel === "package.json" || rel.startsWith(".") || rel === "Dockerfile") return "config";
  if (rel.startsWith("web/") && (rel.endsWith(".css") || rel.endsWith(".html"))) return "asset";
  return "source";
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "devforge-app";
}

/** Ensure the plan always has at least one required field per entity (generator invariant). */
function normalizePlan(plan: ProjectPlan): ProjectPlan {
  const entities = plan.entities.map((e) => {
    const fields = e.fields.map((f) => ({ ...f }));
    if (!fields.some((f) => f.required) && fields.length) {
      const target = fields.find((f) => f.type === "string") || fields[0];
      target.required = true;
    }
    return { ...e, fields };
  });
  return { ...plan, entities };
}

export interface GenerateFilesResult {
  files: GeneratedContentFile[];
  slug: string;
  appName: string;
}

/**
 * PURE generation: builds every file's content in memory. No disk,
 * no side effects — the caller decides where (if anywhere) it lands.
 */
export function generateFiles(input: GenerateFilesInput): GenerateFilesResult {
  const plan = normalizePlan(input.plan);
  const slug = slugify(plan.appName);
  const generatedAt = input.generatedAt ?? new Date().toISOString();

  const files: Record<string, string> = {
    "package.json": packageJson(plan.appName, slug),
    ".env.example": envExample(),
    ".gitignore": gitignore(),
    ".dockerignore": dockerignore(),
    "Dockerfile": dockerfile(plan.appName),
    "README.md": readmeMd({ plan, idea: input.idea, generatedAt, mode: input.mode ?? "deterministic" }),
    "docs/architecture.md": architectureDocMd({
      plan,
      architectSummary:
        input.architectureSummary ??
        "Architecture derived from the structured plan produced by the Research and Architecture departments.",
    }),
    "docs/api.md": apiDocMd(plan),
    "server/schema.js": schemaModule({ appName: plan.appName, tagline: plan.tagline, domain: plan.domain, entities: plan.entities }),
    "server/store.js": storeJs(),
    "server/validate.js": validateJs(),
    "server/stats.js": statsJs(statsImpl(plan.domain)),
    "server/api.js": apiJs(),
    "server/index.js": indexJs(plan.appName),
    "web/index.html": webIndexHtml(plan.appName),
    "web/app.css": webCss(plan.appName),
    "web/app.js": webAppJs(plan.appName),
    "tests/schema.test.js": testsValidate(),
    "tests/store.test.js": testsStore(),
    "tests/stats.test.js": testsStats(statsTestsImpl(plan.domain)),
    "tests/api.test.js": testsApi(),
  };

  const out: GeneratedContentFile[] = Object.entries(files).map(([rel, content]) => ({
    path: rel,
    content,
    bytes: Buffer.byteLength(content, "utf8"),
    kind: kindOf(rel),
  }));
  return { files: out, slug, appName: plan.appName };
}

/** Write a generated file set into a directory (scratch materialization). */
export function materializeGenerated(outDir: string, files: { path: string; content: string }[]): void {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of files) {
    const clean = f.path.replace(/^[/\\]+/, "");
    if (clean.split("/").some((seg) => seg === ".." || seg === "")) {
      throw new Error(`Generator refused illegal path: ${f.path}`);
    }
    const abs = path.resolve(outDir, clean);
    if (!abs.startsWith(path.resolve(outDir) + path.sep)) throw new Error(`Generator refused path escape: ${f.path}`);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content, "utf8");
  }
}

/**
 * Convenience wrapper (tests / local dev): generate + materialize.
 * Production flow uses generateFiles() + Supabase persistence instead.
 */
export function generateProject(input: GenerateFilesInput & { outDir: string }): GenerateResult {
  if (!input.outDir) throw new Error("generateProject requires an outDir");
  const result = generateFiles(input);
  materializeGenerated(input.outDir, result.files);
  return {
    files: result.files.map(({ path: p, bytes, kind }) => ({ path: p, bytes, kind })),
    totalBytes: result.files.reduce((s, f) => s + f.bytes, 0),
    appName: result.appName,
    slug: result.slug,
  };
}

/** Write/patch a single file inside a materialized project dir (repair cycles, scratch only). */
export function patchGeneratedFile(outDir: string, relPath: string, content: string): boolean {
  const clean = relPath.replace(/^[/\\]+/, "");
  if (clean.split("/").some((seg) => seg === ".." || seg === "")) return false;
  const abs = path.resolve(outDir, clean);
  if (!abs.startsWith(path.resolve(outDir) + path.sep)) return false;
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
  return true;
}
