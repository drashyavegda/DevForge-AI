// ─────────────────────────────────────────────────────────────
// DevForge AI — ephemeral execution scratch space
//
// QA needs REAL child processes (node --check, node --test, boot +
// HTTP CRUD smoke) and the generator's self-check needs a directory
// to syntax-check. Serverless filesystems are read-only except the
// OS temp dir, and temp dirs are EPHEMERAL BY DESIGN: this module is
// a per-invocation scratchpad only. The durable copy of every file
// always lives in Supabase (generated-files.ts) — never here.
//
// Layout: <scratchRoot>/devforge-<projectId>-<runId>/…
// ─────────────────────────────────────────────────────────────
import fs from "fs";
import os from "os";
import path from "path";
import { safeRelPath } from "./store";

export function scratchRoot(): string {
  return process.env.DEVFORGE_TMP_DIR ? path.resolve(process.env.DEVFORGE_TMP_DIR) : os.tmpdir();
}

export function projectScratchDir(projectId: string, runId: string): string {
  return path.join(scratchRoot(), `devforge-${projectId}-${runId}`);
}

/**
 * (Re)materialize a file set into the run's scratch dir. Deterministic
 * path, always fresh: removes any previous content first so QA never
 * sees stale files from an earlier invocation.
 */
export function materializeFiles(dir: string, files: { path: string; content: string }[]): string {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files) {
    const rel = safeRelPath(f.path);
    if (!rel) throw new Error(`Refusing to materialize illegal path: ${f.path}`);
    const abs = path.resolve(dir, rel);
    if (!abs.startsWith(path.resolve(dir) + path.sep)) throw new Error(`Path escape rejected: ${f.path}`);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content, "utf8");
  }
  return dir;
}

/** Best-effort cleanup (invocation end / run finalize). */
export function removeScratchDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ephemeral — fine to leave for the platform to reap */
  }
}
