// ── QA runner tests: real subprocess execution & honest reporting ──
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { checkSyntax, runUnitTests } from "../src/lib/qa-runner";

let root: string;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "devforge-qa-test-"));
});
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function project(files: Record<string, string>): string {
  const dir = path.join(root, "proj-" + Math.random().toString(36).slice(2, 8));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return dir;
}

describe("QA runner", () => {
  it("checkSyntax passes clean files and reports broken ones with messages", async () => {
    const dir = project({
      "a.js": "module.exports = 1;",
      "b.js": "function broken( {",
    });
    const checks = await checkSyntax(dir);
    expect(checks.length).toBe(1);
    expect(checks[0].passed).toBe(false);
    expect(checks[0].failures?.length).toBe(1);
    expect(checks[0].failures![0].file).toBe("b.js");
    expect(checks[0].failures![0].message.length).toBeGreaterThan(0);
  });

  it("runUnitTests reports genuine pass counts from node:test", async () => {
    const dir = project({
      "lib/math.js": "module.exports = { add: (a, b) => a + b };",
      "tests/good.test.js": [
        "const test = require('node:test');",
        "const assert = require('node:assert');",
        "const { add } = require('../lib/math');",
        "test('adds', () => assert.strictEqual(add(2, 3), 5));",
        "test('adds again', () => assert.strictEqual(add(10, 1), 11));",
      ].join("\n"),
      "tests/bad.test.js": [
        "const test = require('node:test');",
        "const assert = require('node:assert');",
        "test('deliberately fails', () => assert.strictEqual(1, 2));",
      ].join("\n"),
    });
    const { check } = await runUnitTests(dir);
    expect(check.passed).toBe(false);
    expect(check.detail).toMatch(/2 passed, 1 failed, 3 total/);
  });

  it("runUnitTests flags a missing test directory honestly", async () => {
    const dir = project({ "index.js": "console.log(1);" });
    const { check } = await runUnitTests(dir);
    expect(check.passed).toBe(false);
    expect(check.detail).toMatch(/No tests/);
  });

  it("rejects a tests directory with no discoverable test files", async () => {
    const dir = project({ "tests/helper.js": "module.exports = 1;" });
    const { check } = await runUnitTests(dir);
    expect(check.passed).toBe(false);
    expect(check.detail).toMatch(/No test files/);
  });

  it("all-green suites report pass with real counts", async () => {
    const dir = project({
      "tests/ok.test.js": [
        "const test = require('node:test');",
        "const assert = require('node:assert');",
        "test('one', () => assert.ok(true));",
        "test('two', () => assert.ok(true));",
        "test('three', () => assert.ok(true));",
      ].join("\n"),
    });
    const { check } = await runUnitTests(dir);
    expect(check.passed).toBe(true);
    expect(check.name).toMatch(/3 tests/);
  });
});
