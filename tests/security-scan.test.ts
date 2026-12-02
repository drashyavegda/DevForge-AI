// ── Security scanner tests: real findings on deliberately bad code ──
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { scanProject } from "../src/lib/security-scan";

let root: string;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "devforge-sec-test-"));
});
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function makeProject(files: Record<string, string>): string {
  const dir = path.join(root, "proj-" + Math.random().toString(36).slice(2, 8));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return dir;
}

describe("security scanner", () => {
  it("flags eval, innerHTML, hardcoded secrets and private keys with correct severities", () => {
    const dir = makeProject({
      "server/bad.js": [
        "'use strict';",
        "const password = 'Sup3rSecret123!';",
        "function run(userInput) { return eval(userInput); }",
        "const key = '-----BEGIN RSA PRIVATE KEY-----';",
        "const awsId = 'AKIAIOSFODNN7EXAMPLE';",
      ].join("\n"),
      "web/page.js": [
        "document.getElementById('x').innerHTML = userInput;",
        "document.write('<b>hi</b>');",
      ].join("\n"),
    });
    const report = scanProject(dir);
    const rules = report.findings.map((f) => f.rule);
    expect(rules).toContain("DF-SEC-004"); // eval
    expect(rules).toContain("DF-SEC-005"); // innerHTML
    expect(rules).toContain("DF-SEC-003"); // hardcoded credential
    expect(rules).toContain("DF-SEC-001"); // private key (critical)
    expect(rules).toContain("DF-SEC-002"); // aws key (critical)
    expect(rules).toContain("DF-SEC-006"); // document.write
    const criticals = report.findings.filter((f) => f.severity === "critical");
    expect(criticals.length).toBeGreaterThanOrEqual(2);
    expect(report.score).toBeLessThan(60);
  });

  it("detects weak randomness near secrets and client-side process.env", () => {
    const dir = makeProject({
      "server/token.js": "function makeSessionToken() { return Math.random().toString(36) + Math.random(); } // token generation with Math.random",
      "web/app.js": "const cfg = process.env.SECRET_API_KEY;",
    });
    const report = scanProject(dir);
    const rules = report.findings.map((f) => f.rule);
    expect(rules).toContain("DF-SEC-010"); // weak randomness
    expect(rules).toContain("DF-SEC-007"); // process.env in web/
  });

  it("scores a clean project 100 and reports positive signals", () => {
    const dir = makeProject({
      "server/clean.js": "'use strict';\nconst crypto = require('crypto');\nfunction id() { return crypto.randomUUID(); }\nmodule.exports = { id };",
      "web/index.html": "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
      "package.json": JSON.stringify({ name: "clean", dependencies: {} }),
      ".env.example": "PORT=3000",
      ".gitignore": "node_modules/",
    });
    const report = scanProject(dir);
    const issues = report.findings.filter((f) => f.severity !== "info");
    expect(issues).toEqual([]);
    expect(report.score).toBe(100);
    expect(report.findings.some((f) => f.id === "DF-INFO-001")).toBe(true);
    expect(report.findings.some((f) => f.id === "DF-INFO-003")).toBe(true);
  });

  it("never scans node_modules or reports line numbers off-by-one", () => {
    const dir = makeProject({
      "node_modules/evil/x.js": "eval('bad');",
      "server/good.js": "const a = 1;\nconst b = eval('x'); // DF-SEC-004 should point at line 2",
    });
    const report = scanProject(dir);
    const evalFinding = report.findings.find((f) => f.rule === "DF-SEC-004");
    expect(evalFinding).toBeTruthy();
    expect(evalFinding!.file).toBe("server/good.js");
    expect(evalFinding!.line).toBe(2);
  });
});
