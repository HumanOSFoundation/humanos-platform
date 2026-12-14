begin;

alter table humanos_signals_private.incident_dispatch_plans
  add column status text not null default 'Planned'
    check (status in ('Planned', 'In Transit', 'Delivered')),
  add column status_updated_at timestamptz,
  add column status_updated_by uuid;

create function public.humanos_advance_dispatch_plan(
  p_incident_id text, p_resource_reference text, p_expected_status text
)
returns text
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  target_status text;
  saved_status text;
begin
  perform humanos_signals_private.require_operator();
  target_status := case p_expected_status when 'Planned' then 'In Transit' when 'In Transit' then 'Delivered' end;
  if target_status is null then raise exception 'Invalid dispatch transition' using errcode = '22023'; end if;

  update humanos_signals_private.incident_dispatch_plans d
    set status = target_status, status_updated_at = now(), status_updated_by = auth.uid()
    where d.incident_id = p_incident_id and d.resource_reference = p_resource_reference
      and d.status = p_expected_status
    returning d.status into saved_status;
  if not found then
    select d.status into saved_status from humanos_signals_private.incident_dispatch_plans d
      where d.incident_id = p_incident_id and d.resource_reference = p_resource_reference;
    if saved_status is distinct from target_status then
      raise exception 'Dispatch status changed; reload before retrying' using errcode = '40001';
    end if;
  end if;
  return saved_status;
end;
$$;

create function public.humanos_list_dispatch_statuses(p_incident_id text)
returns table (resource_reference text, status text)
language plpgsql stable security definer set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();
  return query select d.resource_reference, d.status
    from humanos_signals_private.incident_dispatch_plans d where d.incident_id = p_incident_id;
end;
$$;

create function public.humanos_list_incident_progress()
returns table (
  incident_id text, reference text, title text, location_text text, completed_stages integer,
  required_quantity numeric, assigned_quantity numeric, planned_quantity numeric,
  in_transit_quantity numeric, delivered_quantity numeric, unit text
)
language plpgsql stable security definer set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();
  return query
    select s.incident_id, s.reference, s.title, s.location_text, workflow.completed,
      quantities.required, quantities.assigned, quantities.planned,
      quantities.in_transit, quantities.delivered, quantities.common_unit
    from humanos_signals_private.inbox s
    cross join lateral (
      select 3 + count(*)::integer as completed
      from humanos_signals_private.incident_stage_completions c where c.incident_id = s.incident_id
    ) workflow
    cross join lateral (
      select max(a.required_quantity) as required, coalesce(sum(a.assigned_quantity), 0) as assigned,
        coalesce(sum(a.assigned_quantity) filter (where d.status = 'Planned'), 0) as planned,
        coalesce(sum(a.assigned_quantity) filter (where d.status = 'In Transit'), 0) as in_transit,
        coalesce(sum(a.assigned_quantity) filter (where d.status = 'Delivered'), 0) as delivered,
        max(a.unit) as common_unit
      from humanos_signals_private.incident_resource_assignments a
      left join humanos_signals_private.incident_dispatch_plans d
        on d.incident_id = a.incident_id and d.resource_reference = a.resource_reference
      where a.incident_id = s.incident_id
    ) quantities
    where s.kind = 'Need' and s.status = 'Converted to Incident'
    order by s.submitted_at desc nulls last, s.reference;
end;
$$;

revoke all on function public.humanos_advance_dispatch_plan(text,text,text),
  public.humanos_list_dispatch_statuses(text), public.humanos_list_incident_progress()
  from public, anon, authenticated, service_role;
grant execute on function public.humanos_advance_dispatch_plan(text,text,text),
  public.humanos_list_dispatch_statuses(text), public.humanos_list_incident_progress() to authenticated;
commit;
