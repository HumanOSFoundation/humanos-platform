begin;

create table humanos_signals_private.incident_locations (
  incident_id text primary key references humanos_signals_private.reviews(incident_id),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  confirmed_by uuid not null,
  confirmed_at timestamptz not null default now()
);

create table humanos_signals_private.signal_priority_suggestions (
  intake_id bigint primary key references public.intake_registry(id),
  priority text not null check (priority in ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INSUFFICIENT_INFORMATION')),
  reason text not null check (length(btrim(reason)) between 1 and 2000),
  verify text not null check (length(btrim(verify)) between 1 and 2000),
  generated_at timestamptz not null default now(),
  requested_by uuid not null
);

alter table humanos_signals_private.incident_locations enable row level security;
alter table humanos_signals_private.signal_priority_suggestions enable row level security;
revoke all on humanos_signals_private.incident_locations, humanos_signals_private.signal_priority_suggestions
  from public, anon, authenticated, service_role;

create function public.humanos_incident_location(p_incident_id text, p_latitude double precision default null, p_longitude double precision default null)
returns table (latitude double precision, longitude double precision)
language plpgsql security definer set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();
  if not exists (select 1 from humanos_signals_private.reviews r
    where r.incident_id = p_incident_id and r.status = 'Converted to Incident') then
    raise exception 'Verified incident not found' using errcode = 'P0002';
  end if;

  if p_latitude is not null or p_longitude is not null then
    if p_latitude is null or p_longitude is null
      or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
      raise exception 'Invalid map coordinates' using errcode = '22023';
    end if;

    insert into humanos_signals_private.incident_locations
      (incident_id, latitude, longitude, confirmed_by)
    values (p_incident_id, p_latitude, p_longitude, auth.uid())
    on conflict (incident_id) do update set
      latitude = excluded.latitude, longitude = excluded.longitude,
      confirmed_by = excluded.confirmed_by, confirmed_at = now();
  end if;

  return query select l.latitude, l.longitude from humanos_signals_private.incident_locations l
    where l.incident_id = p_incident_id;
end;
$$;

create function public.humanos_list_map_incidents()
returns table (incident_id text, reference text, title text, location_text text, latitude double precision, longitude double precision)
language plpgsql stable security definer set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();
  return query select s.incident_id, s.reference, s.title, s.location_text, l.latitude, l.longitude
    from humanos_signals_private.inbox s
    left join humanos_signals_private.incident_locations l on l.incident_id = s.incident_id
    where s.kind = 'Need' and s.status = 'Converted to Incident' and s.incident_id is not null
    order by s.submitted_at desc nulls last, s.reference;
end;
$$;

create function public.humanos_save_priority_suggestion(p_reference text, p_priority text, p_reason text, p_verify text)
returns void
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  target_id bigint;
begin
  perform humanos_signals_private.require_operator();
  select i.id into target_id from public.intake_registry i
    join humanos_signals_private.inbox s on s.reference = i.humanos_id
    where i.humanos_id = p_reference and s.kind = 'Need' and s.status <> 'Converted to Incident'
    for update of i;

  if not found or exists (
    select 1 from humanos_signals_private.signal_archive a where a.intake_id = target_id
  ) then
    raise exception 'Open request not found' using errcode = 'P0002';
  end if;

  insert into humanos_signals_private.signal_priority_suggestions
    (intake_id, priority, reason, verify, requested_by)
  values (target_id, p_priority, p_reason, p_verify, auth.uid())
  on conflict (intake_id) do update set priority = excluded.priority,
    reason = excluded.reason, verify = excluded.verify, requested_by = excluded.requested_by,
    generated_at = now();
end;
$$;

create function public.humanos_list_ai_priorities()
returns table (reference text, title text, location_text text, priority text, reason text, verify text, incident_id text)
language plpgsql stable security definer set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();
  return query select s.reference, s.title, s.location_text, p.priority, p.reason, p.verify, s.incident_id
    from humanos_signals_private.signal_priority_suggestions p
    join public.intake_registry i on i.id = p.intake_id
    join humanos_signals_private.inbox s on s.reference = i.humanos_id
    where s.kind = 'Need'
      and not exists (select 1 from humanos_signals_private.incident_stage_completions c where c.incident_id = s.incident_id and c.stage_index = 10)
      and not exists (select 1 from humanos_signals_private.signal_archive a where a.intake_id = i.id)
    order by case p.priority when 'CRITICAL' then 1 when 'HIGH' then 2 when 'MEDIUM' then 3
      when 'LOW' then 4 else 5 end, p.generated_at desc, s.reference
    limit 5;
end;
$$;

revoke all on function public.humanos_incident_location(text,double precision,double precision),
  public.humanos_list_map_incidents(), public.humanos_save_priority_suggestion(text,text,text,text),
  public.humanos_list_ai_priorities() from public, anon, authenticated, service_role;
grant execute on function public.humanos_incident_location(text,double precision,double precision),
  public.humanos_list_map_incidents(), public.humanos_save_priority_suggestion(text,text,text,text),
  public.humanos_list_ai_priorities() to authenticated;
commit;
