# DevForge AI 🏭

**An autonomous AI software development company** — a multi-agent organization (CEO → PM → Research → Architect → UI/UX → Developer → QA → Security → DevOps → Delivery) that takes a product idea and turns it into a **real, working, downloadable full-stack application**, with every step executed for real and every claim grounded in actual results.

Built for the Homingo Hack Days **"A2: The Full-Stack AI Firm"** problem statement.

---

## What makes it real (not a simulation)

| Claim | How it's proven |
|---|---|
| **Real code generation** | The developer stage writes actual source files: zero-dependency Node.js backend, schema-driven SPA, `node:test` suites, Dockerfile, README, docs, `.env.example` — 21 files per project, syntax-checked with `node --check` before QA even runs. |
| **Real tests** | QA boots the generated app as an isolated child process (random port, temp data dir), exercises the REST API with live HTTP requests, runs its `node:test` suite, and reports genuine pass/fail counts. The numbers in the UI are parsed from real TAP output — never faked. |
| **Real security analysis** | A 13-rule static analyzer scans the generated code (secrets, eval, path traversal, plaintext endpoints, missing input validation…) and produces a scored report with per-file findings. |
| **Real repair loop** | QA failure → failure details + relevant source are fed back → the developer agent produces targeted patches → files are re-validated → QA re-runs. Bounded by a configurable attempt cap (`DEVFORGE_MAX_DEBUG_CYCLES`, default 3) — no infinite loops. |
| **Real ZIP delivery** | The deliver stage packages the actual generated files into a real ZIP (stored in Supabase Storage); the download endpoint serves it (or re-packages on demand). Unzip it, run `node server/index.js` — it works. |
| **Honest failure** | If a stage genuinely fails, the run fails, the UI shows the failure, and no success is ever claimed. Without an LLM key, repair cycles are refused (no fabricated patches) and the platform says so. |

## LLM modes — clearly labeled, never mixed up

The platform runs in one of two modes, shown on the dashboard, health endpoint and every agent report:

- **Deterministic engine (default, no keys needed):** every agent still runs and produces real, useful artifacts — the plan, architecture, design system, generated code, QA results and security scan are all genuine. The LLM-assisted parts (idea→plan enrichment, AI-authored repair patches) degrade gracefully with visible labels.
- **Live LLM mode:** set any of `OPENAI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` (provider priority order). Agent responses are LLM-generated and **zod-validated**; provider or validation errors fail the stage rather than falling back. File generation still uses deterministic templates derived from the plan, and is not AI-authored code. Secrets never reach the browser.

The demo project button ("personal finance management application" → **FinFlow**) uses real agent execution end-to-end in either mode.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│  Next.js 14 App (TypeScript, Tailwind, lucide-react)        │
│  Landing · Dashboard · Create Project · Project Workspace   │
├─────────────────────────────────────────────────────────────┤
│  REST API + SSE event stream  (zod validation, rate limits) │
├─────────────────────────────────────────────────────────────┤
│  Orchestration engine — custom 12-node graph                │
│  intake → planning → research → architecture → design       │
│  → develop → qa → (fix ↔ qa) → security → devops → review   │
│  → deliver                                                  │
│  · topological wave execution · per-node timeouts           │
│  · retry limits · pause/resume/cancel/approve gates         │
│  · all state + event log in Supabase Postgres               │
│  · single-writer lease (run_leases) protects worker runs    │
│  · crash recovery: stale nodes re-queue after worker restart│
├─────────────────────────────────────────────────────────────┤
│  Agents: CEO (Aria) · PM (Morgan) · Research (Dr. Riley)    │
│  Architect (Atlas) · Designer (Iris) · Developer (Devon)    │
│  QA (Quinn) · Security (Sentinel) · DevOps (Pipeline)       │
├─────────────────────────────────────────────────────────────┤
│  Real execution layer: isolated child processes (timeouts,  │
│  process-group kills, temp dirs) · static security scanner  │
│  · archiver ZIP · GitHub REST publish (server-side token)   │
├─────────────────────────────────────────────────────────────┤
│  Supabase — durable storage (server-side, service-role)     │
│  · Postgres: projects · runs · run_events · project_files   │
│    · project_artifacts · run_leases (+ SQL functions)       │
│  · private Storage bucket "devforge": generated files, ZIPs │
│  · RLS on every table, zero anon/authenticated policies     │
└─────────────────────────────────────────────────────────────┘
```

### Key design decisions

- **Custom graph engine instead of LangGraph** — fewer moving parts, full control over pause/cancel/approval semantics, structured `NodeResult` I/O between agents, and execution state that survives server restarts.
- **Human approval gates** — with `requireApproval`, the run pauses at the architecture blueprint; the reviewer can **approve** or **request changes** (feedback is stored and the architect re-runs with it).
- **QA-fail routing is data-driven** — the graph decides fix-vs-continue from real artifacts and the debug-cycle budget; the engine can never loop forever.
- **CEO review is grounded** — if the LLM suggests "pass" while real QA/security gates failed, the CEO agent overrides the verdict and says it did so.
- **Prompt-injection surface minimized** — user idea text is validated (length, content), never interpolated into shell commands; generated code only ever runs as an isolated child process with a timeout.
- **Supabase persistence + dedicated worker** — the Next.js/Vercel app only creates runs and reads state. A separate long-lived Node worker polls Supabase, claims runs with the TTL lease, executes agent stages and recovers stale `running` nodes after restart. Its local temp directory is ephemeral and used only for isolated QA child processes; durable project data remains in Supabase Postgres + private Storage.

## Security & reliability

- Server-side key management; provider keys are read at startup and never serialized to the client, logs or artifacts.
- Env validation with clear startup warnings; `/api/health` reports engine mode and integration availability.
- Zod validation on every API input; per-IP rate limiting (project creation 30/min, publish 10/min).
- Safe file handling: `safeRelPath` rejects absolute paths and traversal; generated-project file reads are capped at 512 KB and flagged binary where appropriate; Storage deletion uses exact path lists only (no prefix guessing).
- Supabase security: the service-role key lives **only** in server env vars (never `NEXT_PUBLIC_*`, never sent to the browser); every table has RLS enabled with **zero** anon/authenticated policies, so the public anon key cannot read or write anything; the private `devforge` bucket is accessed exclusively through the server.
- Generated code is **never** executed on the app server outside isolated child processes with timeouts, temp scratch dirs and process-group kills — and even there, it's the platform's own verified generator output.
- GitHub integration: token used server-side only; without `GITHUB_TOKEN` the endpoint returns a clear 503 and the ZIP download path remains fully functional.

## Getting started

```bash
cd devforge-ai
npm install
cp .env.example .env.local
```

**Supabase is required** (the platform has no local-disk persistence by design):

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** and run [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql), then [`supabase/migrations/0002_service_role_grants.sql`](supabase/migrations/0002_service_role_grants.sql). The first creates the schema; the second reapplies the server-role grants needed by existing projects. (Or use the CLI: `supabase link && supabase db push`.)
3. In **Project Settings → API**, copy the project URL and the `service_role` key into `.env.local`:
   ```
   SUPABASE_URL=https://YOUR-REF.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=eyJ...
   ```
4. Optional: add any LLM key for live-LLM mode, `GITHUB_TOKEN` for publishing.

```bash
npm run dev                  # http://localhost:3000
node scripts/smoke-test.mjs  # end-to-end verification against the running app
```

Without Supabase credentials every data endpoint returns a clear 503 with setup instructions, and `/api/health` reports `degraded` — no silent breakage, no filesystem fallback.

### Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Dev server on `0.0.0.0:3000` |
| `npm run build && npm start` | Production build + serve |
| `npx vitest run` | Test suite (51 tests: full engine E2E, generator, QA runner, security scanner, Supabase store, analyzer) — runs against an in-memory Supabase fake, no credentials needed |
| `npm run test:live` | Integration test against your **real** Supabase project (requires env vars) |
| `npm run smoke` | HTTP smoke test against a running deployment (`node scripts/smoke-test.mjs [BASE_URL]`) |
| `npx tsc --noEmit` | Type check |

### Environment variables (`.env.example`)

**Required:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `GITHUB_ACTIONS_TOKEN` (fine-grained GitHub token with Actions: Read and write; starts the external worker). Keep these server-side — never use a `NEXT_PUBLIC_` prefix. **Optional:** LLM providers (`OPENAI_API_KEY` + `OPENAI_BASE_URL`/`OPENAI_MODEL`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`), `GITHUB_TOKEN` (publish button). Tuning: `DEVFORGE_MAX_DEBUG_CYCLES` (3), `DEVFORGE_NODE_TIMEOUT_MS` (240000), `DEVFORGE_LEASE_TTL_SEC` (30), `DEVFORGE_WORKER_POLL_MS` (2500), `DEVFORGE_TMP_DIR`, `DEVFORGE_RATE_LIMIT_PER_MIN` (30). `DEVFORGE_DATA_DIR` is gone — all persistence is Supabase.

## Deploying the web app to Vercel

1. Push the repository to GitHub (or use the Vercel CLI).
2. In Vercel: **Add New → Project** → import the repo. Framework preset: Next.js (auto-detected). No build overrides needed (`npm run build` → `next build`).
3. **Settings → Environment Variables** — add for Production + Preview + Development:
   | Variable | Value |
   |---|---|
   | `SUPABASE_URL` | `https://YOUR-REF.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | service-role key from Supabase → Settings → API |
   | `OPENAI_API_KEY` *(optional)* | any LLM provider key for live-LLM mode |
   | `GITHUB_TOKEN` *(optional)* | publish-to-GitHub button |
4. Deploy. There is **no filesystem persistence left to configure** — that's the point: the old `ENOENT mkdir /var/task/data/runs` failure came from writing durable state to the read-only serverless FS; all durable state now lives in Supabase.
5. Verify the deployment:
   ```bash
   node scripts/smoke-test.mjs https://your-app.vercel.app
   ```
   Expected: health OK → project created → run reaches `completed` (real QA + security) → 21 files listed → ZIP downloads with valid bytes → cleanup deletes everything.

**Important:** Vercel serves the UI and API only. It does not execute agent stages. Do not rely on API requests, SSE connections, or Vercel function duration to keep a build alive.

## Running the queue worker with GitHub Actions

**Worker AI configuration:** Set repository Actions secret `GROQ_API_KEY` and Actions variable `DEVFORGE_LLM_PROVIDER=groq`; optionally set Actions variable `GROQ_MODEL` to a model actually available to your account. The worker requires a provider. Run the manually dispatched **DevForge provider check** workflow to test the actual Actions credentials and model without printing the key. Explicit selection avoids `OPENAI_API_KEY` taking precedence. Never paste keys into logs. The worker records its actual provider/model when it starts; Vercel and Actions have separate environments. An HTTP 401 means that provider rejected the worker's authentication, not proof of which configuration value is wrong. Validate the key, account, provider and model in the Actions runtime. Template-generated source files are not presented as AI-authored.

This project uses an **on-demand GitHub Actions runner** instead of an always-on paid background worker. When a run is queued, resumed, or approved, the Vercel API dispatches the workflow. The runner polls Supabase, executes queued runs, and exits after the queue is idle.

1. Merge the worker implementation to the repository's default branch (`main`) after CI passes. GitHub requires a `workflow_dispatch` workflow to exist on the default branch before the dispatch API can start it.
2. In GitHub → repository **Settings → Secrets and variables → Actions**, add:
   - `SUPABASE_URL` — the same Supabase project URL used by Vercel.
   - `SUPABASE_SERVICE_ROLE_KEY` — the same server-only service-role secret used by Vercel.
   - Optional provider secrets: `OPENAI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`.
   - Optional `DEVFORGE_PUBLISH_TOKEN` if generated projects should be published to GitHub.
3. Create a **fine-grained GitHub personal access token** for this repository with **Actions: Read and write** permission. Add it to Vercel as `GITHUB_ACTIONS_TOKEN` (Production + Preview as needed). Optionally set `DEVFORGE_GITHUB_REPOSITORY` to `drashyavegda/DevForge-AI`; otherwise this is the default.
4. Redeploy Vercel. Create a small test project and confirm the GitHub Actions workflow starts and its logs show workflow stages advancing.

The workflow uses a standard Ubuntu runner, not a larger runner. Standard runners are free for public repositories. Private repositories consume the account's included GitHub compute allowance; runs may be blocked after that allowance is exhausted if no payment method is configured. Check GitHub's current Actions billing documentation before relying on it for frequent long runs. Each workflow job has a six-hour maximum, so a single run cannot exceed that runner limit. This is not an always-on service: if GitHub Actions is disabled, the token is missing, or the usage allowance is exhausted, queued runs will wait until the worker can be dispatched.

Never put the Supabase service-role key or GitHub token in a `NEXT_PUBLIC_*` variable or expose either to the browser.
## API surface

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/projects` | POST / GET | Create project (auto-start run) · list with latest run |
| `/api/projects/[id]` | GET / DELETE | Project + runs + artifacts · delete |
| `/api/projects/[id]/run` | POST | Start a run for an existing project |
| `/api/runs/[id]` | GET | Run state (nodes, artifacts, agent statuses, usage) |
| `/api/runs/[id]/control` | POST | `pause` / `resume` / `cancel` / `approve` / `request_changes` |
| `/api/runs/[id]/events` | GET | SSE: persisted event replay → live stream → terminal close |
| `/api/runs/[id]/log` | GET | Full event log (JSON) |
| `/api/projects/[id]/files` | GET | Generated file listing + artifact list |
| `/api/projects/[id]/files/[...path]` | GET | File content (size-capped) |
| `/api/projects/[id]/download` | GET | ZIP of the generated project (fresh artifact or on-demand packaging) |
| `/api/projects/[id]/publish` | POST | Create GitHub repo + push (503 without token) |
| `/api/health` | GET | Engine mode, integrations, limits (503 when Supabase is unconfigured) |

**Error semantics:** every route returns meaningful JSON errors — `400` malformed body, `404` unknown resource, `409` invalid state transition (e.g. pause a queued run, duplicate active run, download before first run), `422` schema violations, `429` rate-limited (with retry seconds), `503` Supabase unreachable/unconfigured (with the real cause + setup hint). A generic "Internal Server Error" is never surfaced; unexpected exceptions are logged server-side with their scope (`[api:projects#POST] …`).

## Testing & verification performed

- **51 automated tests**, including a **full engine end-to-end run against an in-memory Supabase fake**: real deterministic pipeline → 21 generated files persisted (metadata rows + Storage objects) → real QA subprocess (boot + CRUD + stats tests) → security scan → CEO review → real ZIP with PK magic bytes asserted from Storage; plus cancel, pause/resume (lease released/re-acquired), approval-gate (`approve` and `request_changes` → architecture rework → second gate), graph routing logic, and the complete Supabase store contract (PK conflicts, event pagination, batched summaries, lease single-writer/expiry takeover, cascade deletes).
- **`tests/live-supabase.test.ts`** — the same E2E against a **real** Supabase project (`npm run test:live`); skipped automatically when credentials are absent.
- **`scripts/smoke-test.mjs`** — zero-dependency HTTP smoke test for any deployment (health → create → poll run → files → ZIP magic bytes → cleanup).
- **8 product domains** (finance, tasks, inventory, notes, contacts, fitness, recipes, bookmarks + generic) each generate and pass their own test suites.
- Negative paths verified: short idea → 422; publish without token → 503; **all data endpoints without Supabase credentials → 503 with setup instructions** (the deployed-build failure mode, reproduced deliberately); QA genuinely failing → run marked **failed** with the real error surfaced — proof the platform doesn't fake success.

## Honest limitations

- **No deployment is ever performed.** DevOps generates real deployment assets (Dockerfile, env docs, runbook) and the publish step is an explicit user action (GitHub push). Nothing claims a deployed app.
- **Deterministic mode generates from a verified template engine** — the output is real and working, but its creative range is narrower than LLM mode. Repair cycles without an LLM are refused rather than faked.
- **Security scanning is heuristic static analysis**, not a penetration test — the report says so.
- **Research doesn't browse the web** — market analysis is generated from the idea itself and disclaimed as such in the report.
- Generated apps are **zero-dependency by design** (node:http, JSON-file storage) so they run anywhere with no `npm install` and no supply-chain risk; production use would swap in a real database (documented in each generated README).

## Project layout

```
src/
  app/            Next.js App Router: pages + API routes
  components/     workspace tabs, landing schematic, UI primitives
  hooks/          useRunStream (SSE client)
  lib/
    agents/       10 agent handlers (CEO×2, PM, research, architect, designer, developer, qa, security, devops×2)
    engine/       graph definition + lease-guarded orchestration engine
    generator/    verified zero-dependency project generator (templates)
    qa-runner.ts  isolated child-process test runner (ephemeral scratch)
    security-scan.ts  static analyzer (13 rules; pure scanFiles + fs wrapper)
    llm.ts        provider detection + zod-validated completion layer
    supabase.ts   server-only Supabase client factory
    store.ts      Supabase persistence (projects, runs, events, artifacts)
    generated-files.ts  Supabase Storage repository (files + ZIPs)
    scratch.ts    ephemeral per-invocation scratch helpers
tests/            vitest suite + in-memory Supabase fake (helpers/fake-supabase.ts)
supabase/
  migrations/0001_init.sql  schema, functions, RLS, Storage bucket
scripts/smoke-test.mjs      zero-dependency deployment smoke test
```

No `data/` directory exists — there is no local-disk persistence. Durable state lives in Supabase only.

---

*Built December 2026 for Homingo Hack Days. Every number in the UI came from a real execution.*
