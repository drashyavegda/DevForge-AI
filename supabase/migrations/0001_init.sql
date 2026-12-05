-- ═══════════════════════════════════════════════════════════════════
-- DevForge AI — Supabase initial schema (migration 0001)
--
-- Apply with EITHER:
--   a) Supabase Dashboard → SQL Editor → paste this file → Run, or
--   b) Supabase CLI:  supabase link --project-ref <ref>
--                     supabase db push
--
-- Security model: the app talks to Supabase ONLY from the server with
-- the service-role key (which bypasses RLS). RLS is enabled on every
-- table and NO anon/authenticated policies are created, so the public
-- anon key cannot read or write anything. The RPC functions used by
-- the orchestration engine are revoked from anon/authenticated/public.
-- ═══════════════════════════════════════════════════════════════════

-- ── Projects ────────────────────────────────────────────────────────
create table if not exists public.projects (
  id              text primary key,
  name            text not null,
  idea            text not null,
  description     text not null default '',
  audience        text not null default '',
  stack           text not null default '',
  project_type    text not null default 'web-app',
  requirements    text not null default '',
  status          text not null default 'draft',
  require_approval boolean not null default false,
  sample          boolean not null default false,
  latest_run_id   text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ── Runs (execution state; nodes/status live here, artifacts separately) ──
create table if not exists public.runs (
  id                     text primary key,
  project_id             text not null references public.projects(id) on delete cascade,
  status                 text not null default 'queued',
  mode                   text not null default 'deterministic',
  llm_provider           text,
  llm_model              text,
  started_at             timestamptz not null,
  finished_at            timestamptz,
  duration_ms            integer,
  nodes                  jsonb not null default '{}'::jsonb,
  current_nodes          jsonb not null default '[]'::jsonb,
  debug_cycles           integer not null default 0,
  max_debug_cycles       integer not null default 3,
  usage                  jsonb not null default '{"llmCalls":0,"llmErrors":0}'::jsonb,
  approval               jsonb,
  approval_resolved_for  jsonb,
  architecture_feedback  text,
  pause_requested        boolean not null default false,
  cancel_requested       boolean not null default false,
  agent_status           jsonb not null default '{}'::jsonb,
  agent_last_action      jsonb not null default '{}'::jsonb,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index if not exists runs_project_idx on public.runs (project_id);
create index if not exists runs_status_idx  on public.runs (status);

-- ── Agent artifacts (structured per-stage outputs) ──────────────────
create table if not exists public.run_artifacts (
  run_id      text not null references public.runs(id) on delete cascade,
  key         text not null,
  agent       text not null,
  node_id     text not null,
  mode        text not null,
  summary     text not null default '',
  payload     jsonb,
  finished_at timestamptz,
  duration_ms integer,
  primary key (run_id, key)
);

-- ── Execution events (append-only log; seq is the SSE/replay cursor) ──
create table if not exists public.run_events (
  seq      bigint generated always as identity primary key,
  run_id   text not null references public.runs(id) on delete cascade,
  event_id text not null,
  type     text not null,
  agent    text,
  node_id  text,
  title    text not null default '',
  detail   text,
  data     jsonb,
  at       timestamptz not null default now()
);
create index if not exists run_events_run_seq_idx on public.run_events (run_id, seq);

-- ── Generated project files (metadata; bytes live in Storage) ───────
create table if not exists public.project_files (
  project_id text not null references public.projects(id) on delete cascade,
  path       text not null,
  run_id     text,
  bytes      integer not null default 0,
  kind       text not null default 'source',
  updated_at timestamptz not null default now(),
  primary key (project_id, path)
);

-- ── Delivery artifacts (ZIP packages) metadata ──────────────────────
create table if not exists public.project_artifacts (
  project_id   text not null references public.projects(id) on delete cascade,
  name         text not null,
  run_id       text,
  bytes        integer not null default 0,
  storage_path text not null,
  created_at   timestamptz not null default now(),
  primary key (project_id, name)
);

-- ── Engine leases (single-writer guarantee across serverless instances) ──
create table if not exists public.run_leases (
  run_id     text primary key,
  owner      text not null,
  expires_at timestamptz not null
);
create index if not exists run_leases_expiry_idx on public.run_leases (expires_at);

-- ═══════════════════════════════════════════════════════════════════
-- RPC functions used by the orchestration engine
-- ═══════════════════════════════════════════════════════════════════

-- Atomically acquire (or take over an expired lease for) a run.
-- Returns true only for the winning instance.
create or replace function public.devforge_try_acquire_lease(
  p_run_id text, p_owner text, p_ttl_sec integer default 15
) returns boolean
language plpgsql
as $$
declare v_ok boolean := false;
begin
  delete from public.run_leases
   where run_id = p_run_id and expires_at <= now();

  insert into public.run_leases as existing (run_id, owner, expires_at)
  values (p_run_id, p_owner, now() + make_interval(secs => p_ttl_sec))
  on conflict (run_id) do update
     set owner      = excluded.owner,
         expires_at = excluded.expires_at
   where existing.expires_at <= now()
      or existing.owner = excluded.owner;

  select exists(
    select 1 from public.run_leases
     where run_id = p_run_id and owner = p_owner and expires_at > now()
  ) into v_ok;
  return v_ok;
end;
$$;

-- Extend a lease the caller already owns. Returns false if lost.
create or replace function public.devforge_renew_lease(
  p_run_id text, p_owner text, p_ttl_sec integer default 15
) returns boolean
language plpgsql
as $$
declare v_ok boolean := false;
begin
  update public.run_leases
     set expires_at = now() + make_interval(secs => p_ttl_sec)
   where run_id = p_run_id and owner = p_owner;

  select exists(
    select 1 from public.run_leases
     where run_id = p_run_id and owner = p_owner and expires_at > now()
  ) into v_ok;
  return v_ok;
end;
$$;

-- Release a lease (no-op unless the caller owns it).
create or replace function public.devforge_release_lease(p_run_id text, p_owner text)
returns void
language sql
as $$
  delete from public.run_leases where run_id = p_run_id and owner = p_owner;
$$;

-- True while ANY instance holds a non-expired lease for the run.
create or replace function public.devforge_lease_active(p_run_id text)
returns boolean
language sql
stable
as $$
  select exists(
    select 1 from public.run_leases
     where run_id = p_run_id and expires_at > now()
  );
$$;

-- Atomic JSONB merge into a runs column (parallel wave completions
-- must not clobber each other's node/agent-status writes).
create or replace function public.devforge_merge_run_json(
  p_run_id text, p_field text, p_patch jsonb
) returns void
language plpgsql
as $$
begin
  if p_field not in ('nodes', 'agent_status', 'agent_last_action') then
    raise exception 'devforge_merge_run_json: field "%" is not mergeable', p_field;
  end if;
  execute format(
    'update public.runs
        set %I = coalesce(%I, ''{}''::jsonb) || $1::jsonb,
            updated_at = now()
      where id = $2',
    p_field, p_field
  ) using p_patch, p_run_id;
end;
$$;

-- Atomic usage-counter increments (never read-modify-write from the app).
create or replace function public.devforge_bump_usage(
  p_run_id text,
  p_llm_calls integer default 0,
  p_llm_errors integer default 0,
  p_prompt_tokens integer default 0,
  p_completion_tokens integer default 0
) returns void
language sql
as $$
  update public.runs
     set usage = jsonb_build_object(
           'llmCalls',        coalesce((usage->>'llmCalls')::integer, 0)        + p_llm_calls,
           'llmErrors',       coalesce((usage->>'llmErrors')::integer, 0)       + p_llm_errors,
           'promptTokens',    coalesce((usage->>'promptTokens')::integer, 0)    + p_prompt_tokens,
           'completionTokens',coalesce((usage->>'completionTokens')::integer,0) + p_completion_tokens
         ),
         updated_at = now()
   where id = p_run_id;
$$;

-- Atomic debug-cycle counter increment (repair-loop budget).
create or replace function public.devforge_bump_debug_cycles(p_run_id text, p_by integer default 1)
returns void
language sql
as $$
  update public.runs
     set debug_cycles = debug_cycles + p_by,
         updated_at = now()
   where id = p_run_id;
$$;

-- ═══════════════════════════════════════════════════════════════════
-- Row Level Security: ENABLE everywhere, allow nothing publicly.
-- The service-role key (server-side only) bypasses RLS.
-- ═══════════════════════════════════════════════════════════════════
alter table public.projects           enable row level security;
alter table public.runs               enable row level security;
alter table public.run_artifacts      enable row level security;
alter table public.run_events         enable row level security;
alter table public.project_files      enable row level security;
alter table public.project_artifacts  enable row level security;
alter table public.run_leases         enable row level security;

-- No create policies on purpose: anon & authenticated get zero access.

revoke all on table public.projects          from anon, authenticated;
revoke all on table public.runs              from anon, authenticated;
revoke all on table public.run_artifacts     from anon, authenticated;
revoke all on table public.run_events        from anon, authenticated;
revoke all on table public.project_files     from anon, authenticated;
revoke all on table public.project_artifacts from anon, authenticated;
revoke all on table public.run_leases        from anon, authenticated;


-- The service_role bypasses RLS, but it still needs SQL table privileges.
-- Grant the server-side app access explicitly; anon/authenticated remain denied.
grant all privileges on table
  public.projects,
  public.runs,
  public.run_artifacts,
  public.run_events,
  public.project_files,
  public.project_artifacts,
  public.run_leases
to service_role;

grant usage, select on all sequences in schema public to service_role;

-- Engine RPCs: service-role only.
revoke execute on function public.devforge_try_acquire_lease(text, text, integer) from public, anon, authenticated;
revoke execute on function public.devforge_renew_lease(text, text, integer)       from public, anon, authenticated;
revoke execute on function public.devforge_release_lease(text, text)              from public, anon, authenticated;
revoke execute on function public.devforge_lease_active(text)                     from public, anon, authenticated;
revoke execute on function public.devforge_merge_run_json(text, text, jsonb)      from public, anon, authenticated;
revoke execute on function public.devforge_bump_usage(text, integer, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.devforge_bump_debug_cycles(text, integer)       from public, anon, authenticated;

grant execute on function public.devforge_try_acquire_lease(text, text, integer) to service_role;
grant execute on function public.devforge_renew_lease(text, text, integer)       to service_role;
grant execute on function public.devforge_release_lease(text, text)              to service_role;
grant execute on function public.devforge_lease_active(text)                     to service_role;
grant execute on function public.devforge_merge_run_json(text, text, jsonb)      to service_role;
grant execute on function public.devforge_bump_usage(text, integer, integer, integer, integer) to service_role;
grant execute on function public.devforge_bump_debug_cycles(text, integer)       to service_role;

-- ═══════════════════════════════════════════════════════════════════
-- Storage: one PRIVATE bucket. Key layout:
--   projects/<projectId>/files/<relative path>     generated source files
--   projects/<projectId>/artifacts/<name>.zip      delivery packages
-- No bucket policies → only the service role (server-side) can read/write.
-- ═══════════════════════════════════════════════════════════════════
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('devforge', 'devforge', false, 52428800, null)
on conflict (id) do nothing;

revoke all on table storage.objects from anon, authenticated;
