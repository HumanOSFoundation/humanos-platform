-- Append-only operator attestations. Historical Delivered plans remain unconfirmed.
create table humanos_signals_private.dispatch_reports (
  id bigint generated always as identity primary key,
  incident_id text not null, resource_reference text not null,
  kind text not null check (kind in ('dispatch','receipt')),
  details jsonb not null,
  occurred_at timestamptz not null,
  quantity numeric not null check (quantity >= 0),
  confirmed boolean not null,
  recorded_at timestamptz not null default clock_timestamp(),
  recorded_by uuid not null,
  foreign key (incident_id,resource_reference)
    references humanos_signals_private.incident_dispatch_plans (incident_id,resource_reference)
);
create index dispatch_report_lookup on humanos_signals_private.dispatch_reports
  (incident_id,resource_reference,kind,id desc);
alter table humanos_signals_private.dispatch_reports enable row level security;
revoke all on humanos_signals_private.dispatch_reports from public,anon,authenticated;

create function public.humanos_dispatch_reports(p_incident_id text,
  p_reference text default null, p_kind text default null, p_details jsonb default null,
  p_previous bigint default 0)
returns table(report_id bigint, resource_reference text, kind text, details jsonb,
  occurred_at timestamptz, quantity numeric, confirmed boolean, recorded_at timestamptz)
language plpgsql security definer set search_path to 'pg_catalog' as $$
declare
  plan_status text; expected numeric; sent humanos_signals_private.dispatch_reports;
  event_time timestamptz; amount numeric; field text; complete boolean := false;
begin
  perform humanos_signals_private.require_operator();
  if p_kind is not null then
    if p_kind not in ('dispatch','receipt') or jsonb_typeof(p_details) is distinct from 'object'
       or length(p_details::text)>6000 then raise exception 'Invalid report'; end if;
    select d.status,a.assigned_quantity into plan_status,expected
      from humanos_signals_private.incident_dispatch_plans d
      join humanos_signals_private.incident_resource_assignments a using(incident_id,resource_reference)
      where d.incident_id=p_incident_id and d.resource_reference=p_reference for update of d;
    if not found then raise exception 'Dispatch plan not found'; end if;
    if exists (select 1 from humanos_signals_private.incident_stage_completions s
               where s.incident_id=p_incident_id and s.stage_index=10)
      then raise exception 'Incident closed'; end if;
    if p_previous is distinct from coalesce((select max(r.id) from humanos_signals_private.dispatch_reports r
        where r.incident_id=p_incident_id and r.resource_reference=p_reference),0)
      or exists(select 1 from humanos_signals_private.dispatch_reports r where r.incident_id=p_incident_id
        and r.resource_reference=p_reference and r.confirmed)
      then raise exception 'Report changed or already confirmed. Reload.'; end if;

    if exists(select 1 from jsonb_each(p_details) f where jsonb_typeof(f.value)<>'string'
        or length(f.value #>> '{}')>600 or f.key not in ('person','organization','contact','place','time','quantity','notes',
           'vehicle','tracking','releasedBy','condition','proof','verified'))
      then raise exception 'Invalid fields'; end if;
    foreach field in array case when p_kind='dispatch'
      then array['person','organization','place','time','quantity','releasedBy']
      else array['person','organization','place','time','quantity','condition','proof'] end
    loop
      if coalesce(p_details->>field,'') !~ '[^[:space:]]' then raise exception 'Missing %',field; end if;
    end loop;
    event_time := (p_details->>'time')::timestamptz;
    amount := (p_details->>'quantity')::numeric;
    if not isfinite(event_time) or event_time>clock_timestamp() or amount<0 or amount>expected or scale(amount)>3
       then raise exception 'Invalid time or quantity'; end if;
    select r.* into sent from humanos_signals_private.dispatch_reports r where r.incident_id=p_incident_id
      and r.resource_reference=p_reference and r.kind='dispatch' order by r.id desc limit 1;
    if p_kind='dispatch' then
      if sent.id is not null or amount<>expected or
         (coalesce(p_details->>'vehicle','') || coalesce(p_details->>'tracking','')) !~ '[^[:space:]]'
        then raise exception 'Check the shipment quantity and vehicle or tracking reference'; end if;
    else
      if plan_status<>'Delivered' or sent.id is null or event_time<sent.occurred_at or
         p_details->>'condition' not in ('Good','Damaged','Missing','Other') then
        raise exception 'Check delivery status, dispatch and receipt time'; end if;
      complete := amount=expected and p_details->>'condition'='Good' and coalesce(p_details->>'verified','')='yes';
      if not complete and coalesce(p_details->>'notes','') !~ '[^[:space:]]'
        then raise exception 'Explain the discrepancy or pending verification'; end if;
    end if;
    insert into humanos_signals_private.dispatch_reports
      (incident_id,resource_reference,kind,details,occurred_at,quantity,confirmed,recorded_by)
      values(p_incident_id,p_reference,p_kind,p_details,event_time,amount,complete,auth.uid());
  end if;
  return query select r.id,r.resource_reference,r.kind,r.details,r.occurred_at,r.quantity,r.confirmed,r.recorded_at
    from humanos_signals_private.dispatch_reports r where r.incident_id=p_incident_id order by r.id desc;
end $$;
revoke all on function public.humanos_dispatch_reports(text,text,text,jsonb,bigint) from public,anon;
grant execute on function public.humanos_dispatch_reports(text,text,text,jsonb,bigint) to authenticated;

create function humanos_signals_private.guard_dispatch_progress() returns trigger
language plpgsql security definer set search_path to 'pg_catalog' as $$
begin
  if tg_table_name='incident_dispatch_plans' then
    if new.status in ('In Transit','Delivered') and not exists (
      select 1 from humanos_signals_private.dispatch_reports r where r.incident_id=new.incident_id
       and r.resource_reference=new.resource_reference and r.kind='dispatch')
      then raise exception 'Record dispatch details first'; end if;
  elsif tg_table_name='incident_resource_assignments' then
    if exists(select 1 from humanos_signals_private.incident_stage_completions s
        where s.incident_id=new.incident_id and s.stage_index=10) then raise exception 'Incident closed'; end if;
  elsif new.stage_index=10 then
    if exists (
      select 1 from humanos_signals_private.incident_resource_assignments a
      where a.incident_id=new.incident_id and not exists (
        select 1 from humanos_signals_private.dispatch_reports r
        join humanos_signals_private.incident_dispatch_plans d using (incident_id,resource_reference)
        where r.incident_id=a.incident_id and r.resource_reference=a.resource_reference
          and d.status='Delivered' and r.kind='receipt' and r.confirmed and r.quantity=a.assigned_quantity
      )
    ) then raise exception 'Confirm all receipts in Logistics before closure'; end if;
  end if;
  return new;
end $$;
revoke all on function humanos_signals_private.guard_dispatch_progress() from public,anon,authenticated;
create trigger check_dispatch_details before update of status on humanos_signals_private.incident_dispatch_plans
  for each row execute function humanos_signals_private.guard_dispatch_progress();
create trigger check_receipts before insert on humanos_signals_private.incident_stage_completions
  for each row execute function humanos_signals_private.guard_dispatch_progress();
create trigger check_open_incident before insert on humanos_signals_private.incident_resource_assignments
  for each row execute function humanos_signals_private.guard_dispatch_progress();
