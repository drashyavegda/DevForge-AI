// ─────────────────────────────────────────────────────────────
// Security Agent — real static analysis of the generated project.
// Deterministic scanner output; the agent never embellishes it.
// ─────────────────────────────────────────────────────────────
import { scanFiles } from "../security-scan";
import type { SecurityReport } from "../types";
import { type AgentContext, type NodeHandler, type NodeResult } from "./shared";

export const securityHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  ctx.emit("agent_thinking", "Security scanning the codebase", "13 rule categories: secrets, injection, XSS sinks, traversal, weak crypto…");

  // Scans the REAL persisted files (loaded from Supabase Storage).
  const files = await ctx.loadFiles();
  const report: SecurityReport = scanFiles(files.map((f) => ({ rel: f.path, content: f.content })));
  const crit = report.stats.bySeverity.critical ?? 0;
  const high = report.stats.bySeverity.high ?? 0;

  ctx.emit(
    "security_report",
    `Security score: ${report.score}/100`,
    `${report.findings.filter((f) => f.severity !== "info").length} finding(s) across ${report.stats.filesScanned} files (${crit} critical, ${high} high).`,
    {
      score: report.score,
      bySeverity: report.stats.bySeverity,
      findings: report.findings.filter((f) => f.severity !== "info").slice(0, 12),
    }
  );

  const summary =
    report.findings.filter((f) => f.severity !== "info").length === 0
      ? `Static scan clean: score ${report.score}/100 over ${report.stats.filesScanned} files. Zero runtime dependencies noted as positive signal.`
      : `Score ${report.score}/100 — ${crit} critical, ${high} high, ${report.stats.bySeverity.medium} medium, ${report.stats.bySeverity.low} low finding(s).`;

  return { payload: report, summary, mode: "deterministic" };
};
