begin;

create table humanos_signals_private.incident_dispatch_plans (
  incident_id text not null,
  resource_reference text not null,
  origin text not null check (length(btrim(origin)) between 1 and 300),
  destination text not null check (length(btrim(destination)) between 1 and 300),
  planned_date date not null,
  planned_by uuid not null,
  planned_at timestamptz not null default now(),
  primary key (incident_id, resource_reference),
  foreign key (incident_id, resource_reference)
    references humanos_signals_private.incident_resource_assignments(incident_id, resource_reference)
);

alter table humanos_signals_private.incident_dispatch_plans enable row level security;
revoke all on humanos_signals_private.incident_dispatch_plans from public, anon, authenticated, service_role;

create function public.humanos_incident_dispatch_plans(
  p_incident_id text, p_resource_reference text default null,
  p_origin text default null, p_destination text default null, p_planned_date date default null
)
returns table (resource_reference text, origin text, destination text, planned_date date, planned_at timestamptz)
language plpgsql security definer set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();
  if not exists (
    select 1 from humanos_signals_private.reviews r
    where r.incident_id = p_incident_id and r.status = 'Converted to Incident'
  ) then
    raise exception 'Verified incident not found' using errcode = 'P0002';
  end if;

  if p_resource_reference is not null then
    if p_origin is null or length(btrim(p_origin)) not between 1 and 300
      or p_destination is null or length(btrim(p_destination)) not between 1 and 300
      or p_planned_date is null then
      raise exception 'Enter an origin, destination and planned date' using errcode = '22023';
    end if;

    perform 1 from humanos_signals_private.incident_resource_assignments a
      where a.incident_id = p_incident_id and a.resource_reference = p_resource_reference for update;
    if not found then
      raise exception 'Resource must be assigned to this incident' using errcode = 'P0002';
    end if;

    insert into humanos_signals_private.incident_dispatch_plans
      (incident_id, resource_reference, origin, destination, planned_date, planned_by)
    values (p_incident_id, p_resource_reference, btrim(p_origin), btrim(p_destination), p_planned_date, auth.uid())
    on conflict on constraint incident_dispatch_plans_pkey do nothing;
  end if;

  return query select d.resource_reference, d.origin, d.destination, d.planned_date, d.planned_at
    from humanos_signals_private.incident_dispatch_plans d
    where d.incident_id = p_incident_id order by d.planned_at, d.resource_reference;
end;
$$;

revoke all on function public.humanos_incident_dispatch_plans(text,text,text,text,date)
  from public, anon, authenticated, service_role;
grant execute on function public.humanos_incident_dispatch_plans(text,text,text,text,date) to authenticated;
commit;
