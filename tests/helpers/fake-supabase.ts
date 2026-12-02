// ─────────────────────────────────────────────────────────────
// In-memory fake of the Supabase client surface used by DevForge AI.
//
// Implements the PostgREST query-builder subset + rpc() + storage
// used by src/lib/store.ts and src/lib/generated-files.ts, with the
// same semantics as the real service (PK conflicts, maybeSingle,
// identity seq for events, lease RPCs mirroring 0001_init.sql).
//
// Purpose: run the FULL engine end-to-end (real QA child processes,
// real ZIP packaging) in unit tests without credentials. The live
// integration test (tests/live-supabase.test.ts) verifies the real
// thing when SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are present.
// ─────────────────────────────────────────────────────────────

export interface FakeError {
  message: string;
  code?: string;
}
export interface FakeResult<T = unknown> {
  data: T | null;
  error: FakeError | null;
}

type Row = Record<string, unknown>;

interface TableSchema {
  pk: string[];
  identity?: { column: string };
}

const SCHEMAS: Record<string, TableSchema> = {
  projects: { pk: ["id"] },
  runs: { pk: ["id"] },
  run_artifacts: { pk: ["run_id", "key"] },
  run_events: { pk: ["seq"], identity: { column: "seq" } },
  project_files: { pk: ["project_id", "path"] },
  project_artifacts: { pk: ["project_id", "name"] },
  run_leases: { pk: ["run_id"] },
};

export class FakeDatabase {
  tables = new Map<string, Row[]>();
  private counters = new Map<string, number>();
  /** Fault injection: when true, every query fails like a Supabase outage. */
  outage = false;

  clear() {
    this.tables.clear();
    this.counters.clear();
    this.outage = false;
  }

  rows(table: string): Row[] {
    if (!this.tables.has(table)) this.tables.set(table, []);
    return this.tables.get(table)!;
  }

  private matches(row: Row, preds: Predicate[]): boolean {
    return preds.every((p) => p(row));
  }

  private conflictError(table: string, row: Row): FakeError | null {
    const schema = SCHEMAS[table];
    if (!schema) return null;
    const dup = this.rows(table).some((r) => schema.pk.every((k) => r[k] === row[k]));
    return dup ? { message: `duplicate key value violates unique constraint "${table}_pkey"`, code: "23505" } : null;
  }

  insert(table: string, rows: Row[]): FakeResult<Row[]> {
    const schema = SCHEMAS[table];
    if (!schema) return { data: null, error: { message: `relation "${table}" does not exist`, code: "42P01" } };
    const inserted: Row[] = [];
    for (const r of rows) {
      const row = { ...r };
      if (schema.identity) {
        const col = schema.identity.column;
        const next = (this.counters.get(`${table}.${col}`) ?? 0) + 1;
        this.counters.set(`${table}.${col}`, next);
        row[col] = next;
      }
      const err = this.conflictError(table, row);
      if (err) return { data: null, error: err };
      this.rows(table).push(row);
      inserted.push(row);
    }
    return { data: inserted, error: null };
  }

  upsert(table: string, rows: Row[], onConflict: string[]): FakeResult<Row[]> {
    const keys = onConflict.map((k) => k.trim()).filter(Boolean);
    const out: Row[] = [];
    for (const r of rows) {
      const existing = keys.length
        ? this.rows(table).find((row) => keys.every((k) => row[k] === r[k]))
        : undefined;
      if (existing) {
        Object.assign(existing, r);
        out.push(existing);
      } else {
        const res = this.insert(table, [r]);
        if (res.error) return res;
        out.push(res.data![0]);
      }
    }
    return { data: out, error: null };
  }

  update(table: string, patch: Row, preds: Predicate[]): FakeResult<Row[]> {
    const touched: Row[] = [];
    for (const row of this.rows(table)) {
      if (this.matches(row, preds)) {
        Object.assign(row, patch);
        touched.push(row);
      }
    }
    return { data: touched, error: null };
  }

  delete(table: string, preds: Predicate[]): FakeResult<Row[]> {
    const kept: Row[] = [];
    const removed: Row[] = [];
    for (const row of this.rows(table)) {
      if (this.matches(row, preds)) removed.push(row);
      else kept.push(row);
    }
    this.tables.set(table, kept);
    return { data: removed, error: null };
  }

  select(table: string, preds: Predicate[], order?: { column: string; ascending: boolean }, limit?: number): FakeResult<Row[]> {
    let out = this.rows(table).filter((r) => this.matches(r, preds)).map((r) => ({ ...r }));
    if (order) {
      const { column, ascending } = order;
      out.sort((a, b) => {
        const av = a[column];
        const bv = b[column];
        if (av === bv) return 0;
        if (av === null || av === undefined) return 1;
        if (bv === null || bv === undefined) return -1;
        return (av > bv ? 1 : -1) * (ascending ? 1 : -1);
      });
    }
    if (limit !== undefined) out = out.slice(0, limit);
    return { data: out, error: null };
  }
}

type Predicate = (row: Row) => boolean;

export class FakeStorage {
  objects = new Map<string, Uint8Array>();
  clear() {
    this.objects.clear();
  }
}

export const fakeDb = new FakeDatabase();
export const fakeStorage = new FakeStorage();

export function resetFake(): void {
  fakeDb.clear();
  fakeStorage.clear();
}

// ── Query builder ────────────────────────────────────────────

class FakeQueryBuilder implements PromiseLike<FakeResult> {
  private table: string;
  private mode: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private payload: Row[] = [];
  private upsertConflict: string[] = [];
  private preds: Predicate[] = [];
  private orderSpec?: { column: string; ascending: boolean };
  private limitN?: number;
  private wantSelect = false;
  private terminal: "none" | "single" | "maybeSingle" = "none";

  constructor(table: string) {
    this.table = table;
  }

  // Chainable modifiers (ignored for insert payloads).
  select(_cols?: string): this {
    if (this.mode === "select") this.wantSelect = true;
    else this.wantSelect = true; // post-insert/update select
    return this;
  }
  insert(rows: Row | Row[]): this {
    this.mode = "insert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  update(patch: Row): this {
    this.mode = "update";
    this.payload = [patch];
    return this;
  }
  upsert(rows: Row | Row[], opts?: { onConflict?: string }): this {
    this.mode = "upsert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.upsertConflict = opts?.onConflict ? opts.onConflict.split(",") : [];
    return this;
  }
  delete(): this {
    this.mode = "delete";
    return this;
  }
  eq(column: string, value: unknown): this {
    this.preds.push((row) => row[column] === value);
    return this;
  }
  neq(column: string, value: unknown): this {
    this.preds.push((row) => row[column] !== value);
    return this;
  }
  gt(column: string, value: unknown): this {
    this.preds.push((row) => Number(row[column]) > Number(value));
    return this;
  }
  gte(column: string, value: unknown): this {
    this.preds.push((row) => Number(row[column]) >= Number(value));
    return this;
  }
  lt(column: string, value: unknown): this {
    this.preds.push((row) => Number(row[column]) < Number(value));
    return this;
  }
  in(column: string, values: unknown[]): this {
    const set = new Set(values.map((v) => String(v)));
    this.preds.push((row) => set.has(String(row[column])));
    return this;
  }
  not(column: string, operator: string, value: string): this {
    if (operator === "in") {
      const list = value.replace(/[()]/g, "").split(",").map((s) => s.trim());
      this.preds.push((row) => !list.includes(String(row[column])));
    } else if (operator === "is") {
      this.preds.push((row) => (value === "null" ? row[column] !== null : row[column] === null));
    }
    return this;
  }
  order(column: string, opts?: { ascending?: boolean }): this {
    this.orderSpec = { column, ascending: opts?.ascending ?? true };
    return this;
  }
  limit(n: number): this {
    this.limitN = n;
    return this;
  }
  single(): this {
    this.terminal = "single";
    return this;
  }
  maybeSingle(): this {
    this.terminal = "maybeSingle";
    return this;
  }

  private execute(): FakeResult {
    if (fakeDb.outage) {
      return { data: null, error: { message: "fetch failed: simulated Supabase outage", code: "" } };
    }
    switch (this.mode) {
      case "insert": {
        const res = fakeDb.insert(this.table, this.payload);
        return this.shape(res);
      }
      case "upsert": {
        const res = fakeDb.upsert(this.table, this.payload, this.upsertConflict);
        return this.shape(res);
      }
      case "update": {
        const res = fakeDb.update(this.table, this.payload[0], this.preds);
        return this.shape(res);
      }
      case "delete": {
        const res = fakeDb.delete(this.table, this.preds);
        return this.shape(res);
      }
      default: {
        const res = fakeDb.select(this.table, this.preds, this.orderSpec, this.limitN);
        return this.shape(res);
      }
    }
  }

  private shape(res: FakeResult<Row[]>): FakeResult {
    if (res.error) return { data: null, error: res.error };
    const rows = res.data ?? [];
    if (this.terminal === "single") {
      if (rows.length !== 1) {
        return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" } };
      }
      return { data: rows[0], error: null };
    }
    if (this.terminal === "maybeSingle") {
      return { data: rows.length > 0 ? rows[0] : null, error: null };
    }
    return { data: this.wantSelect || this.mode !== "select" ? rows : rows, error: null };
  }

  then<TResult1 = FakeResult, TResult2 = never>(
    onfulfilled?: ((value: FakeResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }
}

// ── RPC implementations (mirror supabase/migrations/0001_init.sql) ──

function rpc(name: string, args: Record<string, unknown>): FakeResult {
  const now = Date.now();
  switch (name) {
    case "devforge_try_acquire_lease": {
      const runId = args.p_run_id as string;
      const owner = args.p_owner as string;
      const ttl = Number(args.p_ttl_sec ?? 15) * 1000;
      const leases = fakeDb.rows("run_leases");
      // delete expired
      const kept = leases.filter((l) => l.run_id !== runId || Number(l.expires_at) > now);
      fakeDb.tables.set("run_leases", kept);
      const existing = kept.find((l) => l.run_id === runId);
      if (existing) {
        if (Number(existing.expires_at) <= now || existing.owner === owner) {
          existing.owner = owner;
          existing.expires_at = now + ttl;
        }
      } else {
        kept.push({ run_id: runId, owner, expires_at: now + ttl });
      }
      const ok = kept.some((l) => l.run_id === runId && l.owner === owner && Number(l.expires_at) > now);
      return { data: ok, error: null };
    }
    case "devforge_renew_lease": {
      const runId = args.p_run_id as string;
      const owner = args.p_owner as string;
      const ttl = Number(args.p_ttl_sec ?? 15) * 1000;
      for (const l of fakeDb.rows("run_leases")) {
        if (l.run_id === runId && l.owner === owner) l.expires_at = now + ttl;
      }
      const ok = fakeDb.rows("run_leases").some(
        (l) => l.run_id === runId && l.owner === owner && Number(l.expires_at) > now
      );
      return { data: ok, error: null };
    }
    case "devforge_release_lease": {
      const runId = args.p_run_id as string;
      const owner = args.p_owner as string;
      fakeDb.tables.set(
        "run_leases",
        fakeDb.rows("run_leases").filter((l) => !(l.run_id === runId && l.owner === owner))
      );
      return { data: null, error: null };
    }
    case "devforge_lease_active": {
      const runId = args.p_run_id as string;
      const ok = fakeDb.rows("run_leases").some((l) => l.run_id === runId && Number(l.expires_at) > now);
      return { data: ok, error: null };
    }
    case "devforge_merge_run_json": {
      const runId = args.p_run_id as string;
      const field = args.p_field as string;
      const patch = (args.p_patch as Row) ?? {};
      if (!["nodes", "agent_status", "agent_last_action"].includes(field)) {
        return { data: null, error: { message: `field "${field}" is not mergeable`, code: "P0001" } };
      }
      const run = fakeDb.rows("runs").find((r) => r.id === runId);
      if (!run) return { data: null, error: null };
      run[field] = { ...((run[field] as Row) ?? {}), ...patch };
      run.updated_at = new Date().toISOString();
      return { data: null, error: null };
    }
    case "devforge_bump_usage": {
      const run = fakeDb.rows("runs").find((r) => r.id === (args.p_run_id as string));
      if (!run) return { data: null, error: null };
      const u = (run.usage as Row) ?? {};
      run.usage = {
        llmCalls: (Number(u.llmCalls) || 0) + Number(args.p_llm_calls ?? 0),
        llmErrors: (Number(u.llmErrors) || 0) + Number(args.p_llm_errors ?? 0),
        promptTokens: (Number(u.promptTokens) || 0) + Number(args.p_prompt_tokens ?? 0),
        completionTokens: (Number(u.completionTokens) || 0) + Number(args.p_completion_tokens ?? 0),
      };
      return { data: null, error: null };
    }
    case "devforge_bump_debug_cycles": {
      const run = fakeDb.rows("runs").find((r) => r.id === (args.p_run_id as string));
      if (!run) return { data: null, error: null };
      run.debug_cycles = (Number(run.debug_cycles) || 0) + Number(args.p_by ?? 1);
      return { data: null, error: null };
    }
    default:
      return { data: null, error: { message: `function ${name}(…) does not exist`, code: "P0001" } };
  }
}

// ── Client factory ───────────────────────────────────────────

export function createFakeSupabaseClient() {
  return {
    from(table: string) {
      return new FakeQueryBuilder(table);
    },
    rpc(name: string, args: Record<string, unknown>) {
      return Promise.resolve(rpc(name, args));
    },
    storage: {
      from(_bucket: string) {
        return {
          async upload(path: string, data: Uint8Array | Buffer | string, _opts?: Record<string, unknown>) {
            fakeStorage.objects.set(path, typeof data === "string" ? new Uint8Array(Buffer.from(data)) : new Uint8Array(data as Uint8Array));
            return { data: { path }, error: null };
          },
          async download(path: string) {
            const obj = fakeStorage.objects.get(path);
            if (!obj) return { data: null, error: { message: "object not found", code: "404" } };
            return { data: new Blob([obj as BlobPart]), error: null };
          },
          async remove(paths: string[]) {
            for (const p of paths) fakeStorage.objects.delete(p);
            return { data: null, error: null };
          },
          async list() {
            return { data: [], error: null };
          },
        };
      },
    },
  };
}
