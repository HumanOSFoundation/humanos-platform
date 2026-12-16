-- Protect custody records separately from operator-facing reports.
create table humanos_signals_private.transport_legs(
 id bigint generated always as identity primary key,
 incident_id text not null, resource_reference text not null, leg int not null,
 details jsonb not null, estimated_departure timestamptz not null, eta timestamptz not null,
 departure timestamptz, arrival timestamptz, handed_to text, proof text,
 created_by uuid not null, departed_by uuid, received_by uuid,
 unique(incident_id,resource_reference,leg),
 foreign key(incident_id,resource_reference) references humanos_signals_private.incident_dispatch_plans,
 check (eta>=estimated_departure and (arrival is null or (departure is not null and arrival>=departure)))
);
create table humanos_signals_private.driver_credentials(
 leg_id bigint primary key references humanos_signals_private.transport_legs(id),
 license_number text not null, verified_by uuid not null, verified_at timestamptz default now()
);
alter table humanos_signals_private.transport_legs enable row level security;
alter table humanos_signals_private.driver_credentials enable row level security;
revoke all on humanos_signals_private.transport_legs, humanos_signals_private.driver_credentials from public,anon,authenticated;

create function public.humanos_transport(p_incident text,p_ref text,p_action text default 'list',p_leg int default 0,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare
 st text; amount numeric; prev humanos_signals_private.transport_legs;
 dep timestamptz; arr timestamptz; event_time timestamptz; last_id bigint; k text; clean jsonb;
begin
 perform humanos_signals_private.require_operator();
 if p_action='license' then
  select jsonb_build_array(jsonb_build_object('number',d.license_number)) into clean
    from humanos_signals_private.driver_credentials d join humanos_signals_private.transport_legs l on l.id=d.leg_id
    where l.incident_id=p_incident and l.resource_reference=p_ref and l.leg=p_leg and d.verified_by=auth.uid();
  if not found then raise exception 'Only the verifying operator can view this license'; end if;
  return clean;
 end if;
 if p_action <> 'list' then
  select d.status,a.assigned_quantity into st,amount from humanos_signals_private.incident_dispatch_plans d
   join humanos_signals_private.incident_resource_assignments a using(incident_id,resource_reference)
   where d.incident_id=p_incident and d.resource_reference=p_ref for update of d;
  if not found or st='Delivered' or exists(select 1 from humanos_signals_private.incident_stage_completions where incident_id=p_incident and stage_index=10)
    then raise exception 'This dispatch is not open'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or length(p_data::text)>6000 or exists(
    select from jsonb_each(p_data) e where jsonb_typeof(value)<>'string' or length(value #>> '{}')>300)
    then raise exception 'Invalid transport data'; end if;
  select * into prev from humanos_signals_private.transport_legs where incident_id=p_incident and resource_reference=p_ref order by leg desc limit 1;
  if p_action='add' then
   if p_leg is distinct from coalesce(prev.leg,0)+1 or (prev.leg is null and st<>'Planned')
      then raise exception 'Reload the current route'; end if;
   foreach k in array array['mode','person','phone','organization','origin','destination','fromZone','toZone','etd','eta','tracking'] loop
    if coalesce(p_data->>k,'') !~ '[^[:space:]]' then raise exception 'Required: %',k; end if;
   end loop;
   if p_data->>'mode' not in ('Road','Sea','Air','Rail','Other') or length(regexp_replace(p_data->>'phone','[^0-9]','','g')) not between 7 and 15
     then raise exception 'Check transport mode and phone'; end if;
   if p_data->>'mode'='Road' and (length(trim(coalesce(p_data->>'license',''))) not between 3 and 64 or (p_data->>'verified') is distinct from 'yes')
     then raise exception 'Check the driver license'; end if;
   dep := (p_data->>'etd')::timestamp at time zone (p_data->>'fromZone');
   arr := (p_data->>'eta')::timestamp at time zone (p_data->>'toZone');
   if not isfinite(dep) or not isfinite(arr) or arr<dep or dep<coalesce(prev.arrival,prev.eta)
      or (dep at time zone (p_data->>'fromZone'))<>(p_data->>'etd')::timestamp
      or (arr at time zone (p_data->>'toZone'))<>(p_data->>'eta')::timestamp
     then raise exception 'Check estimated times and time zones'; end if;
   select jsonb_object_agg(key,value) into clean from jsonb_each(p_data)
    where key in ('mode','person','phone','organization','origin','destination','fromZone','toZone','etd','eta','tracking','vehicle');
   insert into humanos_signals_private.transport_legs(incident_id,resource_reference,leg,details,estimated_departure,eta,created_by)
    values(p_incident,p_ref,p_leg,clean,dep,arr,auth.uid()) returning id into last_id;
   if p_data->>'mode'='Road' then
    insert into humanos_signals_private.driver_credentials(leg_id,license_number,verified_by) values(last_id,trim(p_data->>'license'),auth.uid());
   end if;
  elsif p_action in ('depart','arrive') then
   select * into prev from humanos_signals_private.transport_legs where incident_id=p_incident and resource_reference=p_ref and leg=p_leg;
   if not found or prev.arrival is not null or (prev.departure is null)<>(p_action='depart') then raise exception 'Refresh the route'; end if;
   event_time := (p_data->>'actual')::timestamp at time zone (prev.details->>(case when p_action='depart' then 'fromZone' else 'toZone' end));
   if event_time is null or not isfinite(event_time) or event_time>clock_timestamp() or event_time<prev.departure
    or exists(select 1 from humanos_signals_private.transport_legs where incident_id=p_incident and resource_reference=p_ref and leg<p_leg and (arrival is null or arrival>event_time))
     then raise exception 'Check the actual time and previous handoff'; end if;
   if coalesce(p_data->>'custodian','') !~ '[^[:space:]]' then raise exception 'Enter the custodian'; end if;
   if p_action='depart' then
    if p_leg=1 then
     perform public.humanos_dispatch_reports(p_incident,p_ref,'dispatch',jsonb_build_object(
      'person',prev.details->>'person','organization',prev.details->>'organization','contact',prev.details->>'phone',
      'place',prev.details->>'origin','releasedBy',p_data->>'custodian','tracking',prev.details->>'tracking',
      'time',event_time::text,'quantity',amount::text),0);
     perform public.humanos_advance_dispatch_plan(p_incident,p_ref,'Planned');
    end if;
    update humanos_signals_private.transport_legs set departure=event_time,departed_by=auth.uid(),
      details=details||jsonb_build_object('releasedBy',p_data->>'custodian') where id=prev.id;
   else
    if coalesce(p_data->>'proof','') !~ '[^[:space:]]' then raise exception 'Enter the handoff reference'; end if;
    update humanos_signals_private.transport_legs set arrival=event_time,received_by=auth.uid(),handed_to=p_data->>'custodian',proof=p_data->>'proof' where id=prev.id;
   end if;
  else raise exception 'Invalid transport action'; end if;
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('leg',leg,'owner',created_by=auth.uid(),'details',details,'departure',departure,'arrival',arrival,
   'eta',eta,'etd',estimated_departure,'handedTo',handed_to,'proof',proof) order by leg)
   from humanos_signals_private.transport_legs where incident_id=p_incident and resource_reference=p_ref),'[]'::jsonb);
end $$;
revoke all on function public.humanos_transport(text,text,text,int,jsonb) from public,anon;
grant execute on function public.humanos_transport(text,text,text,int,jsonb) to authenticated;

create function humanos_signals_private.check_handoffs() returns trigger language plpgsql security definer set search_path to 'pg_catalog' as $$
begin
 if new.status='In Transit' and not exists(select 1 from humanos_signals_private.transport_legs l
  where l.incident_id=new.incident_id and l.resource_reference=new.resource_reference and l.leg=1)
  then raise exception 'Record the first transport stage'; end if;
 if new.status='Delivered' and exists(select 1 from humanos_signals_private.transport_legs l
  where l.incident_id=new.incident_id and l.resource_reference=new.resource_reference and l.arrival is null)
  then raise exception 'Finish all handoffs before delivery'; end if;
 return new;
end $$;
create trigger require_handoffs before update of status on humanos_signals_private.incident_dispatch_plans
 for each row execute function humanos_signals_private.check_handoffs();

alter table humanos_signals_private.incident_stage_completions add column closure_reason text,
 alter column completed_by drop not null,
 add constraint actual_actor_or_admin_reason check (completed_by is not null or
 (stage_index=10 and closure_reason is not null and length(trim(closure_reason))>0));

create function humanos_signals_private.check_receipt_time() returns trigger language plpgsql security definer set search_path to 'pg_catalog' as $$
begin
 if new.kind='receipt' and exists(select 1 from humanos_signals_private.transport_legs l where l.incident_id=new.incident_id
   and l.resource_reference=new.resource_reference and (l.arrival is null or l.arrival>new.occurred_at))
 then raise exception 'Receipt must follow the final arrival'; end if;
 return new;
end $$;
create trigger receipt_order before insert on humanos_signals_private.dispatch_reports
 for each row execute function humanos_signals_private.check_receipt_time();
CREATE OR REPLACE FUNCTION public.humanos_list_incident_progress()
 RETURNS TABLE(incident_id text, reference text, title text, location_text text, completed_stages integer, required_quantity numeric, assigned_quantity numeric, planned_quantity numeric, in_transit_quantity numeric, delivered_quantity numeric, unit text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
    where s.kind = 'Need' and s.status = 'Converted to Incident' and not exists(select 1 from humanos_signals_private.incident_stage_completions c where c.incident_id=s.incident_id and c.stage_index=10)
    order by s.submitted_at desc nulls last, s.reference;
end;
$function$;
CREATE OR REPLACE FUNCTION public.humanos_list_map_incidents()
 RETURNS TABLE(incident_id text, reference text, title text, location_text text, latitude double precision, longitude double precision)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform humanos_signals_private.require_operator();
  return query select s.incident_id, s.reference, s.title, s.location_text, l.latitude, l.longitude
    from humanos_signals_private.inbox s
    left join humanos_signals_private.incident_locations l on l.incident_id = s.incident_id
    where s.kind = 'Need' and s.status = 'Converted to Incident' and not exists(select 1 from humanos_signals_private.incident_stage_completions c where c.incident_id=s.incident_id and c.stage_index=10) and s.incident_id is not null
    order by s.submitted_at desc nulls last, s.reference;
end;
$function$;

create function public.humanos_operations_summary() returns jsonb language plpgsql stable security definer set search_path to 'pg_catalog' as $$
begin
 perform humanos_signals_private.require_operator();
 return (
 with active as materialized (
  select s.*, i.id as intake_key from humanos_signals_private.inbox s
   join public.intake_registry i on i.humanos_id=s.reference
   where not exists(select from humanos_signals_private.signal_archive x where x.intake_id=i.id)  and not exists(select 1 from humanos_signals_private.incident_stage_completions c where c.incident_id=s.incident_id and c.stage_index=10)
 ), needs as (
  select n.*,p.priority as ai, count(*) over(partition by lower(trim(n.title)),lower(trim(n.location_text)),lower(trim(n.country))) as copies
  from active n left join humanos_signals_private.signal_priority_suggestions p on p.intake_id=n.intake_key where n.kind='Need'
 ), moves as (
  select a.*,d.status,d.destination,r.occurred_at,r.details->>'releasedBy' as handler,
   n.reference as need_ref, coalesce(t.confirmed,false) as received,
   a.offered_quantity-sum(a.assigned_quantity) over(partition by a.resource_reference order by a.assigned_at,a.incident_id) as balance
  from humanos_signals_private.incident_resource_assignments a
   left join humanos_signals_private.incident_dispatch_plans d using(incident_id,resource_reference)
   left join humanos_signals_private.inbox n on n.incident_id=a.incident_id
   left join humanos_signals_private.dispatch_reports r on r.incident_id=a.incident_id and r.resource_reference=a.resource_reference and r.kind='dispatch'
   left join humanos_signals_private.dispatch_reports t on t.incident_id=a.incident_id and t.resource_reference=a.resource_reference and t.confirmed
 ), inventory as (
  select o.reference,coalesce(m.original,g.qty) as original,coalesce(m.unit,g.unit) as unit,
   coalesce(m.original,g.qty)-coalesce(m.used,0) as available,m.history
  from active o join humanos_signals_private.resources r on r.reference=o.resource_reference
  left join lateral (select case when count(*)=1 then max(quantity) end qty,case when count(*)=1 then max(quantity_unit) end unit
    from public.capability_items where capability_id=r.capability_id) g on true
  left join lateral (select max(offered_quantity) original,max(unit) unit,sum(assigned_quantity) used,
    jsonb_agg(jsonb_build_object('incident',incident_id,'ref',need_ref,'reserved',assigned_at,'departed',occurred_at,
      'qty',assigned_quantity,'balance',balance,'status',coalesce(status,'Reserved'),'received',received,
      'destination',destination,'by',handler) order by assigned_at desc,incident_id desc) history
    from moves where resource_reference=o.reference) m on true
 ), products as (
  select v.reference,v.available,v.unit,lower(trim(coalesce(nullif(i.structured_details->>'item_description_en',''),i.item_description))) as product,o.country
   from inventory v join humanos_signals_private.resources r using(reference)
   join public.capability_items i on i.capability_id=r.capability_id join active o on o.reference=v.reference
   where v.available is null or v.available>0
 ), queue as (
  select n.reference,n.title,n.incident_id,n.location_text,n.priority,n.ai,n.submitted_at,
   n.copies>1 and nullif(trim(n.title),'') is not null and nullif(trim(n.location_text),'') is not null as duplicate,
   (select max(a.required_quantity)-sum(a.assigned_quantity) from humanos_signals_private.incident_resource_assignments a where a.incident_id=n.incident_id) remaining,
   (select max(a.unit) from humanos_signals_private.incident_resource_assignments a where a.incident_id=n.incident_id) unit,
   n.registered_details->>'People affected' as affected,
   (select jsonb_agg(jsonb_build_object('ref',p.reference,'qty',p.available,'unit',p.unit,'country',p.country))
    from (select distinct reference,available,unit,country from products where length(product)>2 and regexp_replace(product,'ibuprofeno','ibuprofen','g')=regexp_replace(lower(trim(n.title)),'ibuprofeno','ibuprofen','g') order by reference limit 5) p) matches
  from needs n
 )
 select jsonb_build_object(
  'inventory',coalesce((select jsonb_object_agg(reference,to_jsonb(inventory)) from inventory),'{}'),
  'closed',coalesce((select jsonb_agg(jsonb_build_object('id',s.incident_id,'ref',s.reference,'title',s.title,
   'location',concat_ws(', ',s.location_text,s.country),'date',c.completed_at,'reason',c.closure_reason) order by c.completed_at desc)
   from humanos_signals_private.incident_stage_completions c join humanos_signals_private.inbox s using(incident_id) where c.stage_index=10),'[]'),
  'queue',coalesce((select jsonb_agg(to_jsonb(queue) order by
   case when upper(priority)='CRITICAL' or ai='CRITICAL' then 1 when upper(priority)='HIGH' or ai='HIGH' then 2
   when upper(priority)='MEDIUM' or ai='MEDIUM' then 3 else 4 end,submitted_at,reference) from queue),'[]'),
  'late',coalesce((select jsonb_agg(jsonb_build_object('id',incident_id,'ref',resource_reference,'leg',leg,'eta',eta))
    from humanos_signals_private.transport_legs where arrival is null and eta<now()),'[]'),
  'pending',coalesce((select jsonb_agg(jsonb_build_object('id',incident_id,'ref',resource_reference)) from moves where status='Delivered' and not received),'[]')
 ));
end $$;
revoke all on function public.humanos_operations_summary() from public,anon;
grant execute on function public.humanos_operations_summary() to authenticated;
