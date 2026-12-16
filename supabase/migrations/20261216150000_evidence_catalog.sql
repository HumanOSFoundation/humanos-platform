-- Keep original completion clicks for audit. An operator review is a separate attestation.
create table humanos_signals_private.workflow_reviews (
 incident_id text not null, stage_index integer not null check(stage_index between 3 and 10),
 evidence text not null, source text not null, operator_id uuid not null, reviewed_at timestamptz not null default now(),
 primary key(incident_id,stage_index)
);
alter table humanos_signals_private.workflow_reviews enable row level security;
revoke all on humanos_signals_private.workflow_reviews from public,anon,authenticated;

create or replace function public.humanos_incident_workflow(p_incident_id text,p_complete_stage integer)
returns table(stage_index integer,completed_at timestamptz)
language plpgsql security definer set search_path to 'pg_catalog' as $$
begin
 perform humanos_signals_private.require_operator();
 if p_complete_stage is not null then raise exception 'Use the evidence review form'; end if;
 if not exists(select from humanos_signals_private.reviews r where r.incident_id=p_incident_id and r.status='Converted to Incident')
 then raise exception 'Incident not found'; end if;
 return query select c.stage_index,coalesce(w.reviewed_at,c.completed_at)
 from humanos_signals_private.incident_stage_completions c
 left join humanos_signals_private.workflow_reviews w using(incident_id,stage_index)
 where c.incident_id=p_incident_id and (w.incident_id is not null or exists(
   select from humanos_signals_private.incident_stage_completions x where x.incident_id=p_incident_id and x.stage_index=10))
 order by c.stage_index;
end $$;

create function public.humanos_stage_review(p_id text,p_step integer default null,p_detail text default null,p_source text default null)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare target int; blocker text; total int; planned int; moved int; delivered int; confirmed int;
begin
 perform humanos_signals_private.require_operator();
 perform 1 from humanos_signals_private.reviews r where r.incident_id=p_id and r.status='Converted to Incident' for update;
 if not found then raise exception 'Incident not found'; end if;
 select coalesce(max(stage_index),2)+1 into target from public.humanos_incident_workflow(p_id,null);
 select count(*),count(d.incident_id),count(*) filter(where d.status in ('In Transit','Delivered')),
 count(*) filter(where d.status='Delivered'),count(r.id) into total,planned,moved,delivered,confirmed
 from humanos_signals_private.incident_resource_assignments a
 left join humanos_signals_private.incident_dispatch_plans d using(incident_id,resource_reference)
 left join humanos_signals_private.dispatch_reports r on r.incident_id=a.incident_id and r.resource_reference=a.resource_reference and r.confirmed
 where a.incident_id=p_id;
 blocker:=case
  when target>10 then 'Case closed'
  when target>=5 and total=0 then 'Assign at least one resource in Resources.'
  when target>=7 and planned<>total then 'Create a dispatch plan for every assignment in Logistics.'
  when target>=8 and moved<>total then 'Record actual departure for every assignment in Logistics.'
  when target>=9 and delivered<>total then 'Delivery is pending for one or more assignments.'
  when target=10 and confirmed<>total then 'Confirm every receipt in Logistics before closing.'
 end;
 if p_step is not null then
  if target<>p_step then raise exception 'Stage changed. Reload before reviewing.'; end if;
  if blocker is not null then raise exception '%',blocker; end if;
  if length(btrim(coalesce(p_detail,''))) not between 15 and 1200 or length(btrim(coalesce(p_source,''))) not between 3 and 180
    or coalesce(p_detail,'') !~ '[[:alpha:]]' then raise exception 'Provide findings and a verifiable source'; end if;
  insert into humanos_signals_private.workflow_reviews(incident_id,stage_index,evidence,source,operator_id)
   values(p_id,target,btrim(p_detail),btrim(p_source),auth.uid());
  insert into humanos_signals_private.incident_stage_completions(incident_id,stage_index,completed_by)
   values(p_id,target,auth.uid()) on conflict do nothing;
 end if;
 return jsonb_build_object('step',target,'blocker',blocker,'total',total,'planned',planned,'moved',moved,'delivered',delivered,'confirmed',confirmed,
  'history',coalesce((select jsonb_agg(jsonb_build_object('step',c.stage_index,'recorded',c.completed_at,
    'verified',w.reviewed_at,'detail',w.evidence,'source',w.source,'reason',c.closure_reason) order by c.stage_index)
    from humanos_signals_private.incident_stage_completions c left join humanos_signals_private.workflow_reviews w using(incident_id,stage_index)
    where c.incident_id=p_id),'[]'));
end $$;
revoke all on function public.humanos_stage_review(text,int,text,text) from public,anon;
grant execute on function public.humanos_stage_review(text,int,text,text) to authenticated;

create view humanos_signals_private.stock_lines as
select r.reference,
 case when count(i.capability_id)=1 then max(i.quantity) end as qty,
 case when count(i.capability_id)=1 then max(coalesce(nullif(i.quantity_unit_other,''),i.quantity_unit)) end as unit,
 string_agg(distinct i.category,', ') as category,
 string_agg(i.item_description,', ' order by i.item_order) as products,
 case when count(i.capability_id)=1 then coalesce(nullif(lower(trim(max(i.item_description))),''),r.reference) else r.reference end as product
from humanos_signals_private.resources r left join public.capability_items i on i.capability_id=r.capability_id group by r.reference;
revoke all on humanos_signals_private.stock_lines from public,anon,authenticated;

create function public.humanos_resource_catalog(p_id text) returns jsonb
language plpgsql stable security definer set search_path to 'pg_catalog' as $$
begin
 perform humanos_signals_private.require_operator();
 if not exists(select from humanos_signals_private.inbox s where s.incident_id=p_id and s.status='Converted to Incident') then raise exception 'Incident not found'; end if;
 return (with suggested as (select reference from public.humanos_find_incident_resource_candidates(p_id)),
 catalog as (
 select s.reference,s.title,s.help_type,s.location_text,s.country,s.region,s.city,s.description,s.registered_details,
  l.products,l.product,coalesce(l.category,s.help_type) category,
  coalesce(a.original,l.qty) original,coalesce(a.unit,l.unit) as stock_unit,
  coalesce(a.original,l.qty)-coalesce(a.used,0) available,
  exists(select 1 from suggested m where m.reference=s.reference) suggested,
  (select max(x.required_quantity) from humanos_signals_private.incident_resource_assignments x
   join humanos_signals_private.stock_lines z on z.reference=x.resource_reference
   where x.incident_id=p_id and z.product=l.product and x.unit=lower(trim(coalesce(a.unit,l.unit)))) as required
 from humanos_signals_private.inbox s join humanos_signals_private.stock_lines l on l.reference=s.resource_reference
 join public.intake_registry i on i.humanos_id=s.reference
 left join lateral (select max(x.offered_quantity) original,max(x.unit) unit,sum(x.assigned_quantity) used
 from humanos_signals_private.incident_resource_assignments x where x.resource_reference=l.reference) a on true
 where s.kind='Offer' and s.status='Verified' and not exists(select from humanos_signals_private.signal_archive x where x.intake_id=i.id)
 and not exists(select from humanos_signals_private.incident_resource_assignments x where x.resource_reference=l.reference and x.incident_id=p_id)
 )
 select coalesce(jsonb_agg(to_jsonb(catalog) order by suggested desc,reference desc),'[]') from catalog where available is null or available>0);
end $$;
revoke all on function public.humanos_resource_catalog(text) from public,anon;
grant execute on function public.humanos_resource_catalog(text) to authenticated;
CREATE OR REPLACE FUNCTION public.humanos_incident_assignments(p_incident_id text, p_resource_reference text DEFAULT NULL::text, p_required numeric DEFAULT NULL::numeric, p_offered numeric DEFAULT NULL::numeric, p_assigned numeric DEFAULT NULL::numeric, p_unit text DEFAULT NULL::text)
 RETURNS TABLE(resource_reference text, required_quantity numeric, offered_quantity numeric, assigned_quantity numeric, unit text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  normalized_unit text := lower(btrim(p_unit));
  line humanos_signals_private.stock_lines%rowtype;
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

      select * into line from humanos_signals_private.stock_lines l where l.reference=p_resource_reference;
      if exists(select 1 from public.intake_registry i join humanos_signals_private.signal_archive x on x.intake_id=i.id where i.humanos_id=p_resource_reference)
       then raise exception 'Resource archived'; end if;
      if not exists(select 1 from humanos_signals_private.incident_resource_assignments x where x.resource_reference=p_resource_reference)
       and ((line.qty is not null and p_offered<>line.qty) or (nullif(trim(line.unit),'') is not null and lower(trim(line.unit))<>normalized_unit))
       then raise exception 'Use the registered quantity and unit'; end if;
      if exists (
        select 1 from humanos_signals_private.incident_resource_assignments a
        join humanos_signals_private.stock_lines l on l.reference=a.resource_reference
        where (a.incident_id = p_incident_id and l.product=line.product and a.unit=normalized_unit and a.required_quantity<>p_required)
           or (a.resource_reference = p_resource_reference and (a.offered_quantity <> p_offered or a.unit <> normalized_unit))
      ) then raise exception 'Quantity or unit differs from the confirmed allocation record'; end if;

      if p_assigned + coalesce((select sum(a.assigned_quantity) from humanos_signals_private.incident_resource_assignments a
                    where a.resource_reference = p_resource_reference), 0) > p_offered
         or p_assigned + coalesce((select sum(a.assigned_quantity) from humanos_signals_private.incident_resource_assignments a
                    join humanos_signals_private.stock_lines l on l.reference=a.resource_reference
                    where a.incident_id = p_incident_id and l.product=line.product and a.unit=normalized_unit), 0) > p_required then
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
$function$;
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
      from humanos_signals_private.workflow_reviews c where c.incident_id = s.incident_id
    ) workflow
    cross join lateral (
      select max(a.required_quantity) as required, coalesce(sum(a.assigned_quantity), 0) as assigned,
        coalesce(sum(a.assigned_quantity) filter (where d.status = 'Planned'), 0) as planned,
        coalesce(sum(a.assigned_quantity) filter (where d.status = 'In Transit'), 0) as in_transit,
        coalesce(sum(a.assigned_quantity) filter (where d.status = 'Delivered'), 0) as delivered,
        case when count(distinct (line.product,a.unit))>1 then null else max(a.unit) end as common_unit
      from humanos_signals_private.incident_resource_assignments a
      join humanos_signals_private.stock_lines line on line.reference=a.resource_reference
      left join humanos_signals_private.incident_dispatch_plans d
        on d.incident_id = a.incident_id and d.resource_reference = a.resource_reference
      where a.incident_id = s.incident_id
    ) quantities
    where s.kind = 'Need' and s.status = 'Converted to Incident' and not exists(select 1 from humanos_signals_private.incident_stage_completions c where c.incident_id=s.incident_id and c.stage_index=10)
    order by s.submitted_at desc nulls last, s.reference;
end;
$function$;
CREATE OR REPLACE FUNCTION public.humanos_operations_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
   (select max(a.required_quantity)-sum(a.assigned_quantity) from humanos_signals_private.incident_resource_assignments a join humanos_signals_private.stock_lines l on l.reference=a.resource_reference where a.incident_id=n.incident_id having count(distinct(l.product,a.unit))=1 and max(l.product)=lower(trim(n.title))) remaining,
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
end $function$;
