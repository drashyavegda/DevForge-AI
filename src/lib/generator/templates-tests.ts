// ─────────────────────────────────────────────────────────────
// Generator templates — generated app's tests/ (node:test, zero deps).
// These are REAL tests executed by the DevForge QA agent.
// ─────────────────────────────────────────────────────────────

export function testsValidate(): string {
  return `'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { validateRecord, coerceField } = require('../server/validate');
const schema = require('../server/schema');

const first = schema.entities[0];

function validInput(entity) {
  const input = {};
  for (const f of entity.fields) {
    if (!f.required) continue;
    if (f.type === 'number') input[f.name] = 10;
    else if (f.type === 'date') input[f.name] = '2024-01-15';
    else if (f.type === 'enum') input[f.name] = (f.enumValues || ['x'])[0];
    else if (f.type === 'boolean') input[f.name] = 'true';
    else input[f.name] = 'Sample value';
  }
  return input;
}

test('schema is well-formed', function () {
  assert.ok(schema.entities.length >= 1, 'at least one entity');
  const plurals = new Set();
  for (const e of schema.entities) {
    assert.ok(e.fields.length >= 2, e.name + ' needs at least 2 fields');
    assert.ok(!plurals.has(e.plural), 'unique plural for ' + e.plural);
    plurals.add(e.plural);
    for (const f of e.fields) {
      if (f.type === 'enum') assert.ok((f.enumValues || []).length >= 2, e.name + '.' + f.name + ' enum needs values');
    }
  }
});

test('valid record passes validation', function () {
  const result = validateRecord(schema, first.name, validInput(first));
  assert.strictEqual(result.ok, true, JSON.stringify(result.errors));
});

test('missing required field fails', function () {
  const required = first.fields.find(function (f) { return f.type === 'string' && f.required; }) || first.fields.find(function (f) { return f.required; });
  const input = validInput(first);
  delete input[required.name];
  const result = validateRecord(schema, first.name, input);
  assert.strictEqual(result.ok, false);
  assert.ok(result.errors.length >= 1);
});

test('invalid enum value fails', function () {
  const enumField = first.fields.find(function (f) { return f.type === 'enum'; });
  if (!enumField) return; // schema without enums — nothing to test
  const input = validInput(first);
  input[enumField.name] = 'definitely-not-a-valid-option';
  const result = validateRecord(schema, first.name, input);
  assert.strictEqual(result.ok, false);
});

test('numbers are coerced from strings', function () {
  const numberField = first.fields.find(function (f) { return f.type === 'number'; });
  if (!numberField) return;
  const result = coerceField(numberField, '12.5');
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.value, 12.5);
});

test('invalid date fails', function () {
  const dateField = first.fields.find(function (f) { return f.type === 'date'; });
  if (!dateField) return;
  const result = coerceField(dateField, 'not-a-date');
  assert.strictEqual(result.ok, false);
});

test('unknown fields are stripped', function () {
  const input = Object.assign(validInput(first), { __evil: 'x', id: 'hacked' });
  const result = validateRecord(schema, first.name, input);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.value.__evil, undefined);
  assert.strictEqual(result.value.id, undefined);
});

test('non-object bodies are rejected', function () {
  const result = validateRecord(schema, first.name, 'nope');
  assert.strictEqual(result.ok, false);
});
`;
}

export function testsStore(): string {
  return `'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../server/store');
const schema = require('../server/schema');

const plural = schema.entities[0].plural;

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devforge-test-'));
  return { dir: dir, store: createStore({ dir: dir }) };
}

test('create, read, update, delete round-trip', function (t) {
  const env = tempStore();
  t.after(function () { fs.rmSync(env.dir, { recursive: true, force: true }); });
  const created = env.store.create(plural, { marker: 'alpha' });
  assert.ok(created.id, 'gets an id');
  assert.ok(created.createdAt, 'gets a timestamp');
  assert.strictEqual(env.store.all(plural).length, 1);

  const fetched = env.store.get(plural, created.id);
  assert.strictEqual(fetched.marker, 'alpha');

  const updated = env.store.update(plural, created.id, { marker: 'beta' });
  assert.strictEqual(updated.marker, 'beta');
  assert.strictEqual(updated.id, created.id, 'id is immutable');

  assert.strictEqual(env.store.remove(plural, created.id), true);
  assert.strictEqual(env.store.all(plural).length, 0);
  assert.strictEqual(env.store.remove(plural, created.id), false);
});

test('data persists across store instances', function (t) {
  const env = tempStore();
  t.after(function () { fs.rmSync(env.dir, { recursive: true, force: true }); });
  env.store.create(plural, { marker: 'persistent' });
  const reopened = createStore({ dir: env.dir });
  assert.strictEqual(reopened.all(plural).length, 1);
  assert.strictEqual(reopened.all(plural)[0].marker, 'persistent');
});

test('invalid collection names are rejected', function (t) {
  const env = tempStore();
  t.after(function () { fs.rmSync(env.dir, { recursive: true, force: true }); });
  assert.throws(function () { env.store.all('../etc'); });
});
`;
}

export function testsStats(statsTests: string): string {
  return `'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { computeStats } = require('../server/stats');
const schema = require('../server/schema');

${statsTests}

test('stats return cards and breakdowns shape', function () {
  const data = {};
  for (const e of schema.entities) data[e.plural] = [];
  const stats = computeStats(schema, data);
  assert.ok(Array.isArray(stats.cards), 'cards array');
  assert.ok(Array.isArray(stats.breakdowns), 'breakdowns array');
  for (const card of stats.cards) {
    assert.ok(typeof card.label === 'string');
    assert.ok(card.value !== undefined);
  }
});
`;
}

export function testsApi(): string {
  return `'use strict';
// Boot-level API contract tests: exercise the router in-process
// (no network) through a minimal request/response double.
const test = require('node:test');
const assert = require('node:assert');
const { createApi } = require('../server/api');
const { createStore } = require('../server/store');
const schema = require('../server/schema');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function makeRes() {
  const res = {
    statusCode: 0, headers: null, body: '',
    writeHead: function (status, headers) { this.statusCode = status; this.headers = headers || {}; return this; },
    end: function (chunk) { this.body = chunk === undefined ? '' : String(chunk); },
  };
  return res;
}

function makeReq(method, url, body) {
  const { Readable } = require('node:stream');
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  req.method = method;
  req.url = url;
  return req;
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devforge-api-'));
  const store = createStore({ dir: dir });
  const api = createApi({ store: store, schema: schema });
  return { dir, store, api };
}

test('health endpoint responds ok', async function () {
  const env = setup();
  const res = makeRes();
  await env.api.handle(makeReq('GET', '/api/health'), res);
  assert.strictEqual(res.statusCode, 200);
  const payload = JSON.parse(res.body);
  assert.strictEqual(payload.status, 'ok');
  fs.rmSync(env.dir, { recursive: true, force: true });
});

test('schema endpoint exposes entities', async function () {
  const env = setup();
  const res = makeRes();
  await env.api.handle(makeReq('GET', '/api/schema'), res);
  assert.strictEqual(res.statusCode, 200);
  const payload = JSON.parse(res.body);
  assert.ok(payload.entities.length >= 1);
  fs.rmSync(env.dir, { recursive: true, force: true });
});

test('CRUD lifecycle works end to end', async function () {
  const env = setup();
  const entity = schema.entities[0];
  const input = {};
  for (const f of entity.fields) {
    if (!f.required) continue;
    if (f.type === 'number') input[f.name] = 5;
    else if (f.type === 'date') input[f.name] = '2024-02-02';
    else if (f.type === 'enum') input[f.name] = f.enumValues[0];
    else if (f.type === 'boolean') input[f.name] = 'true';
    else input[f.name] = 'Test record';
  }

  // Create
  let res = makeRes();
  await env.api.handle(makeReq('POST', '/api/' + entity.plural, input), res);
  assert.strictEqual(res.statusCode, 201, res.body);
  const created = JSON.parse(res.body).item;
  assert.ok(created.id);

  // List
  res = makeRes();
  await env.api.handle(makeReq('GET', '/api/' + entity.plural), res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(JSON.parse(res.body).total, 1);

  // Patch
  res = makeRes();
  await env.api.handle(makeReq('PATCH', '/api/' + entity.plural + '/' + created.id, {}), res);
  assert.strictEqual(res.statusCode, 200);

  // Delete
  res = makeRes();
  await env.api.handle(makeReq('DELETE', '/api/' + entity.plural + '/' + created.id), res);
  assert.strictEqual(res.statusCode, 200);

  // 404 afterwards
  res = makeRes();
  await env.api.handle(makeReq('GET', '/api/' + entity.plural + '/' + created.id), res);
  assert.strictEqual(res.statusCode, 404);

  fs.rmSync(env.dir, { recursive: true, force: true });
});

test('invalid input is rejected with 422', async function () {
  const env = setup();
  const entity = schema.entities[0];
  const res = makeRes();
  await env.api.handle(makeReq('POST', '/api/' + entity.plural, {}), res);
  assert.strictEqual(res.statusCode, 422);
  fs.rmSync(env.dir, { recursive: true, force: true });
});

test('unknown routes return 404', async function () {
  const env = setup();
  const res = makeRes();
  const handled = await env.api.handle(makeReq('GET', '/api/nope'), res);
  assert.strictEqual(res.statusCode, 404);
  fs.rmSync(env.dir, { recursive: true, force: true });
});
`;
}
