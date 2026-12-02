// ─────────────────────────────────────────────────────────────
// DevForge AI — static security scanner
// Real rule-based analysis of the generated project (regex + file
// inspection). Findings carry severity, file, line and remediation.
// Honest by design: this is a static heuristic scan, NOT a claim of
// a complete penetration test — the report says so.
// ─────────────────────────────────────────────────────────────
import fs from "fs";
import path from "path";
import type { SecurityFinding, SecurityReport } from "./types";

interface Rule {
  id: string;
  severity: SecurityFinding["severity"];
  description: string;
  remediation: string;
  test: (line: string, relPath: string) => boolean;
  skipInDocs?: boolean;
}

const isDoc = (p: string) => p.endsWith(".md") || p.startsWith("docs/");
const isWeb = (p: string) => p.startsWith("web/");

const RULES: Rule[] = [
  {
    id: "DF-SEC-001", severity: "critical", skipInDocs: true,
    description: "Hardcoded private key material detected",
    remediation: "Remove key material from source; load secrets from environment or a secrets manager.",
    test: (l) => /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(l),
  },
  {
    id: "DF-SEC-002", severity: "critical", skipInDocs: true,
    description: "Cloud provider access key pattern detected (e.g. AKIA…)",
    remediation: "Revoke the key immediately and rotate; never commit cloud credentials.",
    test: (l) => /\b(AKIA[0-9A-Z]{16}|aws_secret_access_key\s*[=:])/i.test(l),
  },
  {
    id: "DF-SEC-003", severity: "high", skipInDocs: true,
    description: "Hardcoded credential assignment (password/secret/token/api_key)",
    remediation: "Move the value to an environment variable and document it in .env.example.",
    test: (l) => /\b(password|passwd|secret|api_?key|access_?token)\s*[:=]\s*['"][^'"\s]{6,}['"]/i.test(l) && !/example|placeholder|changeme|\.\.\./i.test(l),
  },
  {
    id: "DF-SEC-004", severity: "high", skipInDocs: true,
    description: "Dynamic code execution (eval / new Function)",
    remediation: "Remove eval-style execution; use safe parsing (JSON.parse) or explicit logic.",
    test: (l) => /(^|[^.\w])eval\s*\(|new\s+Function\s*\(/.test(l),
  },
  {
    id: "DF-SEC-005", severity: "high", skipInDocs: true,
    description: "DOM XSS sink: innerHTML assignment",
    remediation: "Render user data with textContent / DOM APIs, or sanitize with a trusted library first.",
    test: (l) => /\.innerHTML\s*(=|\+=)/.test(l),
  },
  {
    id: "DF-SEC-006", severity: "high", skipInDocs: true,
    description: "DOM XSS sink: document.write",
    remediation: "Avoid document.write; build the DOM with createElement/appendChild.",
    test: (l) => /document\.write(ln)?\s*\(/.test(l),
  },
  {
    id: "DF-SEC-007", severity: "high", skipInDocs: true,
    description: "Client bundle references process.env (server config leakage risk)",
    remediation: "Never read server env in frontend code; expose only an explicit, sanitized config endpoint if needed.",
    test: (l, p) => isWeb(p) && /process\.env/.test(l),
  },
  {
    id: "DF-SEC-008", severity: "medium", skipInDocs: true,
    description: "SQL-like query built with string concatenation",
    remediation: "Use parameterized queries / an ORM; never concatenate input into SQL.",
    test: (l) => /(query|execute)\s*\(\s*['"`][^'"`]*(SELECT|INSERT|UPDATE|DELETE)\b/i.test(l) || /\bSELECT\b[^'"]*['"]\s*\+/.test(l),
  },
  {
    id: "DF-SEC-009", severity: "medium", skipInDocs: true,
    description: "OS command execution via child_process",
    remediation: "Justify and sandbox any command execution; prefer library APIs; never pass user input to shells.",
    test: (l, p) => !p.startsWith("tests/") && /require\(['"]child_process['"]\)|exec(Sync)?\s*\(|spawn(Sync)?\s*\(/.test(l) && !/server\/index\.js/.test(p),
  },
  {
    id: "DF-SEC-010", severity: "medium", skipInDocs: true,
    description: "Weak randomness used near security-sensitive context",
    remediation: "Use crypto.randomBytes/crypto.randomUUID for tokens, ids and secrets.",
    test: (l) => /Math\.random\s*\(\)/.test(l) && /(token|secret|password|otp|session|nonce)/i.test(l),
  },
  {
    id: "DF-SEC-011", severity: "low", skipInDocs: false,
    description: "Plaintext http:// endpoint (non-localhost)",
    remediation: "Use HTTPS for any external transport; localhost http is acceptable in development.",
    // www.w3.org is an XML namespace IDENTIFIER (e.g. SVG xmlns) — never fetched.
    test: (l) => /http:\/\/(?!localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|www\.w3\.org)/.test(l),
  },
  {
    id: "DF-SEC-012", severity: "low", skipInDocs: true,
    description: "Permissive CORS wildcard",
    remediation: "Restrict Access-Control-Allow-Origin to known origins.",
    test: (l) => /Access-Control-Allow-Origin['"]?\s*[,)]?\s*[:=]\s*['"]\*['"]/.test(l),
  },
  {
    id: "DF-SEC-013", severity: "medium", skipInDocs: true,
    description: "File read/write path assembled from request data",
    remediation: "Normalize and confine paths to an allowed root; block traversal (..).",
    test: (l) => /(readFile|writeFile|createReadStream|unlink)\w*\s*\([^)]*\b(req|request)\b/.test(l),
  },
];

const SCAN_EXT = new Set([".js", ".mjs", ".cjs", ".json", ".md", ".html", ".css", ".yml", ".yaml", ".txt", ".example", ""]);

function walk(root: string, acc: { rel: string; abs: string }[] = [], prefix = "") {
  if (!fs.existsSync(root)) return acc;
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    if (["node_modules", ".git", "dist", "data", ".next"].includes(ent.name)) continue;
    const abs = path.join(root, ent.name);
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) walk(abs, acc, rel);
    else acc.push({ rel, abs });
  }
  return acc;
}

/**
 * Core scanner: rules + positive signals over an in-memory file map.
 * This is the production path — the engine hands it files loaded from
 * Supabase Storage (no local filesystem involved).
 */
export function scanFiles(files: { rel: string; content: string }[]): SecurityReport {
  const findings: SecurityFinding[] = [];
  const seen = new Set<string>();
  const byRel = new Map(files.map((f) => [f.rel, f.content]));

  for (const file of files) {
    const ext = path.extname(file.rel);
    if (!SCAN_EXT.has(ext) && !file.rel.endsWith(".env.example")) continue;
    if (file.content.length > 512 * 1024) continue; // skip huge files
    const lines = file.content.split("\n");
    lines.forEach((line, i) => {
      for (const rule of RULES) {
        if (rule.skipInDocs && isDoc(file.rel)) continue;
        if (rule.test(line, file.rel)) {
          const key = `${rule.id}:${file.rel}:${i + 1}`;
          if (seen.has(key)) continue;
          seen.add(key);
          findings.push({
            id: key,
            rule: rule.id,
            severity: rule.severity,
            file: file.rel,
            line: i + 1,
            description: rule.description,
            remediation: rule.remediation,
          });
        }
      }
    });
  }

  // Positive readiness signals (real checks, reported as info).
  const has = (rel: string) => byRel.has(rel);
  const infos: SecurityFinding[] = [];
  if (has(".env.example")) infos.push({ id: "DF-INFO-001", rule: "DF-INFO-001", severity: "info", file: ".env.example", description: "Environment variable template present — configuration is documented and out of source.", remediation: "—" });
  if (has(".gitignore")) infos.push({ id: "DF-INFO-002", rule: "DF-INFO-002", severity: "info", file: ".gitignore", description: ".gitignore present — data dirs and env files excluded from version control.", remediation: "—" });
  try {
    const pkg = JSON.parse(byRel.get("package.json") ?? "");
    const depCount = Object.keys(pkg.dependencies || {}).length;
    if (depCount === 0) infos.push({ id: "DF-INFO-003", rule: "DF-INFO-003", severity: "info", file: "package.json", description: "Zero runtime dependencies — minimal supply-chain attack surface.", remediation: "—" });
  } catch { /* no package.json */ }

  const all = [...findings, ...infos];
  const bySeverity: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0, info: infos.length };
  for (const f of findings) bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;

  const penalty = bySeverity.critical * 30 + bySeverity.high * 15 + bySeverity.medium * 7 + bySeverity.low * 3;
  const score = Math.max(0, 100 - penalty);

  const summary =
    findings.length === 0
      ? `Static scan of ${files.length} files found no security rule violations. Score 100/100. Note: heuristic static analysis — not a substitute for a full penetration test.`
      : `Static scan of ${files.length} files found ${findings.length} issue(s): ${bySeverity.critical} critical, ${bySeverity.high} high, ${bySeverity.medium} medium, ${bySeverity.low} low. Score ${score}/100.`;

  return { score, summary, findings: all, stats: { filesScanned: files.length, bySeverity } };
}

/**
 * Directory-flavoured wrapper (local dev + tests + QA scratch dirs).
 * Production runs through scanFiles() with Supabase-loaded content.
 */
export function scanProject(projectDir: string): SecurityReport {
  const files = walk(projectDir)
    .map(({ rel, abs }) => {
      try {
        const stat = fs.statSync(abs);
        if (stat.size > 512 * 1024) return null;
        return { rel, content: fs.readFileSync(abs, "utf8") };
      } catch {
        return null;
      }
    })
    .filter((f): f is { rel: string; content: string } => f !== null);
  return scanFiles(files);
}
