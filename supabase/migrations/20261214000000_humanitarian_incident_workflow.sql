begin;

create table if not exists humanos_signals_private.incident_stage_completions (
  incident_id text not null references humanos_signals_private.reviews(incident_id),
  stage_index integer not null check (stage_index between 3 and 10),
  completed_at timestamptz not null default now(),
  completed_by uuid not null,
  primary key (incident_id, stage_index)
);

alter table humanos_signals_private.incident_stage_completions enable row level security;
revoke all on humanos_signals_private.incident_stage_completions from public, anon, authenticated, service_role;

create or replace function public.humanos_incident_workflow(
  p_incident_id text, p_complete_stage integer
)
returns table (stage_index integer, completed_at timestamptz)
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  next_stage integer;
begin
  perform humanos_signals_private.require_operator();

  if p_complete_stage is null then
    perform 1 from humanos_signals_private.reviews r
    where r.incident_id = p_incident_id and r.status = 'Converted to Incident';
  else
    perform 1 from humanos_signals_private.reviews r
    where r.incident_id = p_incident_id and r.status = 'Converted to Incident'
    for update;
  end if;

  if not found then
    raise exception 'Incident not found' using errcode = 'P0002';
  end if;

  if p_complete_stage is not null then
    select coalesce(max(c.stage_index), 2) + 1 into next_stage
    from humanos_signals_private.incident_stage_completions c
    where c.incident_id = p_incident_id;

    if p_complete_stage < 3 or p_complete_stage > 10 or p_complete_stage > next_stage then
      raise exception 'Invalid workflow stage' using errcode = '22023';
    end if;

    if p_complete_stage = next_stage then
      insert into humanos_signals_private.incident_stage_completions
        (incident_id, stage_index, completed_by)
      values (p_incident_id, p_complete_stage, auth.uid());
    end if;
  end if;

  return query
    select c.stage_index, c.completed_at
    from humanos_signals_private.incident_stage_completions c
    where c.incident_id = p_incident_id
    order by c.stage_index;
end;
$$;

revoke all on function public.humanos_incident_workflow(text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.humanos_incident_workflow(text, integer) to authenticated;

commit;
