begin;

create table humanos_signals_private.incident_resource_assignments (
  incident_id text not null references humanos_signals_private.reviews(incident_id),
  resource_reference text not null references humanos_signals_private.resources(reference),
  required_quantity numeric(16,3) not null check (required_quantity > 0),
  offered_quantity numeric(16,3) not null check (offered_quantity > 0),
  assigned_quantity numeric(16,3) not null check (assigned_quantity > 0),
  unit text not null,
  assigned_by uuid not null,
  assigned_at timestamptz not null default now(),
  primary key (incident_id, resource_reference)
);

alter table humanos_signals_private.incident_resource_assignments enable row level security;
revoke all on humanos_signals_private.incident_resource_assignments from public, anon, authenticated, service_role;

create function public.humanos_incident_assignments(
  p_incident_id text, p_resource_reference text default null,
  p_required numeric default null, p_offered numeric default null,
  p_assigned numeric default null, p_unit text default null
)
returns table (resource_reference text, required_quantity numeric, offered_quantity numeric, assigned_quantity numeric, unit text)
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  normalized_unit text := lower(btrim(p_unit));
  allocations humanos_signals_private.incident_resource_assignments%rowtype;
begin
  perform humanos_signals_private.require_operator();
  perform 1 from humanos_signals_private.reviews r where r.incident_id = p_incident_id for update;
  if not found then raise exception 'Incident not found'; end if;

  if p_resource_reference is not null then
    if p_required is null or p_offered is null or p_assigned is null
      or p_required not between 0.001 and 9999999999999
      or p_offered not between 0.001 and 9999999999999
      or p_assigned not between 0.001 and 9999999999999
      or scale(p_required) > 3 or scale(p_offered) > 3 or scale(p_assigned) > 3
      or normalized_unit is null or length(normalized_unit) not between 1 and 30 then
      raise exception 'Enter valid quantities and a common unit';
    end if;

    perform 1 from humanos_signals_private.resources r
      where r.reference = p_resource_reference for update;
    if not found then raise exception 'Registered offer not found'; end if;

    select a.* into allocations from humanos_signals_private.incident_resource_assignments a
      where a.incident_id = p_incident_id and a.resource_reference = p_resource_reference;

    if found then
      if (allocations.required_quantity, allocations.offered_quantity, allocations.assigned_quantity, allocations.unit)
         is distinct from (p_required, p_offered, p_assigned, normalized_unit) then
        raise exception 'This offer is already assigned to the incident';
      end if;
    else
      if not exists (
        select 1 from humanos_signals_private.inbox s
        where s.resource_reference = p_resource_reference and s.status = 'Verified'
      ) then raise exception 'The registered offer must be verified'; end if;

      if exists (
        select 1 from humanos_signals_private.incident_resource_assignments a
        where (a.incident_id = p_incident_id and (a.required_quantity <> p_required or a.unit <> normalized_unit))
           or (a.resource_reference = p_resource_reference and (a.offered_quantity <> p_offered or a.unit <> normalized_unit))
      ) then raise exception 'Quantity or unit differs from the confirmed allocation record'; end if;

      if p_assigned + coalesce((select sum(a.assigned_quantity) from humanos_signals_private.incident_resource_assignments a
                    where a.resource_reference = p_resource_reference), 0) > p_offered
         or p_assigned + coalesce((select sum(a.assigned_quantity) from humanos_signals_private.incident_resource_assignments a
                    where a.incident_id = p_incident_id), 0) > p_required then
        raise exception 'Assignment exceeds the remaining need or offer quantity';
      end if;

      insert into humanos_signals_private.incident_resource_assignments
        (incident_id, resource_reference, required_quantity, offered_quantity, assigned_quantity, unit, assigned_by)
      values (p_incident_id, p_resource_reference, p_required, p_offered, p_assigned, normalized_unit, auth.uid());
    end if;
  end if;

  return query select a.resource_reference, a.required_quantity, a.offered_quantity, a.assigned_quantity, a.unit
    from humanos_signals_private.incident_resource_assignments a
    where a.incident_id = p_incident_id order by a.assigned_at, a.resource_reference;
end;
$$;

revoke all on function public.humanos_incident_assignments(text,text,numeric,numeric,numeric,text)
  from public, anon, authenticated, service_role;
grant execute on function public.humanos_incident_assignments(text,text,numeric,numeric,numeric,text) to authenticated;

commit;
