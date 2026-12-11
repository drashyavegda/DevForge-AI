-- Re-apply server-role grants for installations that applied 0001
-- before its explicit service_role grants were added. Safe to run repeatedly.
-- anon/authenticated remain denied by RLS + revokes.
grant usage on schema public to service_role;
grant all privileges on table public.projects, public.runs, public.run_artifacts,
 public.run_events, public.project_files, public.project_artifacts, public.run_leases
to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on function public.devforge_try_acquire_lease(text, text, integer) to service_role;
grant execute on function public.devforge_renew_lease(text, text, integer) to service_role;
grant execute on function public.devforge_release_lease(text, text) to service_role;
grant execute on function public.devforge_lease_active(text) to service_role;
grant execute on function public.devforge_merge_run_json(text, text, jsonb) to service_role;
grant execute on function public.devforge_bump_usage(text, integer, integer, integer, integer) to service_role;
grant execute on function public.devforge_bump_debug_cycles(text, integer) to service_role;
grant all privileges on table storage.objects to service_role;
