-- Operators can only read the narrow audit projection below.
create table humanos_signals_private.allocation_events(
 id bigint generated always as identity primary key,
 incident_id text not null, resource_reference text not null, action text not null,
 before_qty numeric not null, after_qty numeric not null, unit text not null,
 reason text not null, proof text, actor uuid not null, at_time timestamptz not null default clock_timestamp(),
 snapshot jsonb, reported_qty numeric
);
create index allocation_history on humanos_signals_private.allocation_events(incident_id,resource_reference,id);
alter table humanos_signals_private.allocation_events enable row level security;
revoke all on humanos_signals_private.allocation_events from public,anon,authenticated;
insert into humanos_signals_private.allocation_events(incident_id,resource_reference,action,before_qty,after_qty,unit,reason,actor,at_time)
 select incident_id,resource_reference,'Assigned',0,assigned_quantity,unit,'Original allocation',assigned_by,assigned_at
 from humanos_signals_private.incident_resource_assignments;

create function humanos_signals_private.audit_new_assignment() returns trigger language plpgsql security definer set search_path to 'pg_catalog' as $$
declare prior jsonb;
begin
 with previous as (delete from humanos_signals_private.workflow_reviews where incident_id=new.incident_id and stage_index>=5 returning *)
 select jsonb_agg(to_jsonb(previous)) into prior from previous;
 insert into humanos_signals_private.allocation_events(incident_id,resource_reference,action,before_qty,after_qty,unit,reason,actor,at_time,snapshot)
 values(new.incident_id,new.resource_reference,'Assigned',0,new.assigned_quantity,new.unit,'Original allocation',new.assigned_by,new.assigned_at,jsonb_build_object('reviews',prior));
 return new;
end $$;
create trigger audit_assignment after insert on humanos_signals_private.incident_resource_assignments for each row execute function humanos_signals_private.audit_new_assignment();

create function public.humanos_assignment_changes(p_id text default null,p_ref text default null,p_action text default null,
 p_qty numeric default null,p_version bigint default null,p_reason text default null,p_proof text default null,p_status text default null)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare
 a humanos_signals_private.incident_resource_assignments;
 plan_row humanos_signals_private.incident_dispatch_plans;
 st text; closed boolean; saved jsonb; prior jsonb; qty numeric; product_key text;
begin
 perform humanos_signals_private.require_operator();
 if p_id is null and p_ref is null then raise exception 'Select a case or resource'; end if;
 if p_action is not null then
  if p_id is null or p_ref is null or p_action not in ('Edit','Cancel','Incident','Return','Correction')
    or length(trim(coalesce(p_reason,''))) not between 5 and 800 or length(coalesce(p_proof,''))>200
    then raise exception 'Enter a reason and valid action'; end if;
  perform 1 from humanos_signals_private.reviews where incident_id=p_id and status='Converted to Incident' for update;
  if not found then raise exception 'Unknown incident'; end if;
  perform 1 from humanos_signals_private.resources where reference=p_ref for update;
  select * into a from humanos_signals_private.incident_resource_assignments where incident_id=p_id and resource_reference=p_ref for update;
  if not found or p_version is distinct from (select max(id) from humanos_signals_private.allocation_events where incident_id=p_id and resource_reference=p_ref)
     then raise exception 'Assignment changed. Refresh before retrying.'; end if;
  select * into plan_row from humanos_signals_private.incident_dispatch_plans where incident_id=p_id and resource_reference=p_ref for update;
  st:=coalesce(plan_row.status,'Reserved');
  if exists(select from humanos_signals_private.dispatch_reports where incident_id=p_id and resource_reference=p_ref and confirmed) then st:='Confirmed'; end if;
  select exists(select from humanos_signals_private.incident_stage_completions where incident_id=p_id and stage_index=10) into closed;
  if st is distinct from p_status then raise exception 'Shipment changed. Refresh before retrying.'; end if;
  qty:=a.assigned_quantity;
  if p_action in ('Edit','Cancel') then
   if closed or st not in ('Reserved','Planned') or exists(select from humanos_signals_private.dispatch_reports where incident_id=p_id and resource_reference=p_ref)
    or exists(select from humanos_signals_private.transport_legs where incident_id=p_id and resource_reference=p_ref and departure is not null)
     then raise exception 'Already dispatched or closed. Original allocation is locked.'; end if;
   saved:=jsonb_build_object('assignment',to_jsonb(a),'plan',to_jsonb(plan_row));
   if p_action='Edit' then
    if p_qty is null or p_qty<=0 or p_qty=a.assigned_quantity or scale(p_qty)>3 or p_qty>a.offered_quantity
     then raise exception 'Enter a different positive quantity within the offer'; end if;
    select product into product_key from humanos_signals_private.stock_lines where reference=p_ref;
    if p_qty+coalesce((select sum(x.assigned_quantity) from humanos_signals_private.incident_resource_assignments x where x.resource_reference=p_ref and x.incident_id<>p_id),0)>a.offered_quantity
     or p_qty+coalesce((select sum(x.assigned_quantity) from humanos_signals_private.incident_resource_assignments x join humanos_signals_private.stock_lines z on z.reference=x.resource_reference
       where x.incident_id=p_id and x.resource_reference<>p_ref and z.product=product_key and x.unit=a.unit),0)>a.required_quantity
      then raise exception 'Quantity exceeds available stock or remaining need'; end if;
    qty:=p_qty;
    update humanos_signals_private.incident_resource_assignments set assigned_quantity=qty where incident_id=p_id and resource_reference=p_ref;
   else
    qty:=0;
    -- Archive the planned route privately in the same transaction; never expose credentials through the history.
    saved:=saved||jsonb_build_object('route',(select jsonb_agg(jsonb_build_object('leg',to_jsonb(l),'credential',to_jsonb(c)))
     from humanos_signals_private.transport_legs l left join humanos_signals_private.driver_credentials c on c.leg_id=l.id
     where l.incident_id=p_id and l.resource_reference=p_ref));
    delete from humanos_signals_private.driver_credentials c using humanos_signals_private.transport_legs l
      where c.leg_id=l.id and l.incident_id=p_id and l.resource_reference=p_ref;
    delete from humanos_signals_private.transport_legs where incident_id=p_id and resource_reference=p_ref;
    delete from humanos_signals_private.incident_dispatch_plans where incident_id=p_id and resource_reference=p_ref;
    delete from humanos_signals_private.incident_resource_assignments where incident_id=p_id and resource_reference=p_ref;
   end if;
   with previous as (delete from humanos_signals_private.workflow_reviews where incident_id=p_id and stage_index>=5 returning *)
    select jsonb_agg(to_jsonb(previous)) into prior from previous;
   saved:=saved||jsonb_build_object('reviews',prior);
  else
   if (st='Confirmed' and p_action<>'Correction') or st not in ('In Transit','Delivered','Confirmed')
    or (st='In Transit' and p_action='Correction') or (closed and p_action<>'Correction') then raise exception 'Invalid action for dispatch status'; end if;
   if (p_action<>'Incident' or st='Delivered') and length(trim(coalesce(p_proof,'')))<3 then raise exception 'Enter a supporting document reference'; end if;
   if p_action in ('Return','Correction') and (p_qty is null or scale(p_qty)>3 or p_qty<0 or p_qty>a.assigned_quantity or (p_action='Return' and p_qty=0)) then raise exception 'Check the reported quantity'; end if;
   if p_action='Return' and p_qty+coalesce((select sum(reported_qty) from humanos_signals_private.allocation_events where incident_id=p_id and resource_reference=p_ref and action='Return'),0)>a.assigned_quantity then raise exception 'Return exceeds the dispatched quantity'; end if;
  end if;
  insert into humanos_signals_private.allocation_events(incident_id,resource_reference,action,before_qty,after_qty,unit,reason,proof,actor,snapshot,reported_qty)
  values(p_id,p_ref,p_action,a.assigned_quantity,qty,a.unit,trim(p_reason),nullif(trim(p_proof),''),auth.uid(),saved,case when p_action in ('Return','Correction') then p_qty end);
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'incident',e.incident_id,'ref',e.resource_reference,'action',e.action,'before',e.before_qty,
   'after',e.after_qty,'unit',e.unit,'actor',e.actor,'at',e.at_time,'reason',e.reason,'proof',e.proof,'reported',e.reported_qty,'title',s.products,
   'status',case when exists(select 1 from humanos_signals_private.dispatch_reports r where r.incident_id=e.incident_id and r.resource_reference=e.resource_reference and r.confirmed)
      then 'Confirmed' else coalesce(d.status,'Reserved') end) order by e.id desc),'[]')
  from humanos_signals_private.allocation_events e left join humanos_signals_private.stock_lines s on s.reference=e.resource_reference
   left join humanos_signals_private.incident_dispatch_plans d on d.incident_id=e.incident_id and d.resource_reference=e.resource_reference
   where (p_id is null or e.incident_id=p_id) and (p_action is not null or p_ref is null or e.resource_reference=p_ref));
end $$;
revoke all on function public.humanos_assignment_changes(text,text,text,numeric,bigint,text,text,text) from public,anon;
grant execute on function public.humanos_assignment_changes(text,text,text,numeric,bigint,text,text,text) to authenticated;
-- The existing private need-evidence bucket already enforces 50 MiB and image/video types.
create table humanos_signals_private.incident_files(
 object_path text primary key, incident_id text not null references humanos_signals_private.reviews(incident_id),
 stage_index integer not null check(stage_index between 0 and 10), caption text not null, mime text not null, bytes bigint not null,
 operator_id uuid not null, prepared_at timestamptz not null default now()
);
create index incident_files_index on humanos_signals_private.incident_files(incident_id,prepared_at);
alter table humanos_signals_private.incident_files enable row level security;
revoke all on humanos_signals_private.incident_files from public,anon,authenticated;

create function humanos_signals_private.incident_object_allowed(object_key text,writing boolean)
returns boolean language sql stable security definer set search_path to 'pg_catalog' as $$
 select exists(select 1 from humanos_signals_private.operators where user_id=auth.uid())
 and exists(select 1 from humanos_signals_private.incident_files f
 join humanos_signals_private.reviews v on v.incident_id=f.incident_id
 where f.object_path=object_key and v.status='Converted to Incident'
   and not exists(select from humanos_signals_private.signal_archive x where x.intake_id=v.intake_id)
   and (not writing or (f.operator_id=auth.uid() and f.prepared_at>now()-interval '1 hour')));
$$;
revoke all on function humanos_signals_private.incident_object_allowed(text,boolean) from public,anon;
grant execute on function humanos_signals_private.incident_object_allowed(text,boolean) to authenticated;
create policy "Read private incident photos and videos" on storage.objects for select to authenticated
 using (bucket_id='need-evidence' and name like 'incident-ops/%' and humanos_signals_private.incident_object_allowed(name,false));
create policy "Upload registered incident media" on storage.objects for insert to authenticated
 with check (bucket_id='need-evidence' and name like 'incident-ops/%' and humanos_signals_private.incident_object_allowed(name,true));

create function public.humanos_incident_files(p_id text,p_stage integer default null,p_note text default '',p_mime text default null,p_size bigint default null)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare key_path text; suffix text;
begin
 perform humanos_signals_private.require_operator();
 if not exists(select from humanos_signals_private.reviews r where r.incident_id=p_id and r.status='Converted to Incident'
   and not exists(select from humanos_signals_private.signal_archive x where x.intake_id=r.intake_id)) then raise exception 'Incident unavailable'; end if;
 if p_stage is not null then
  suffix:=case p_mime when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/heic' then 'heic' when 'video/mp4' then 'mp4' when 'video/quicktime' then 'mov' end;
  if suffix is null or p_stage not between 0 and 10 or length(p_note)>400 or p_size is null or p_size not between 1 and 52428800 then raise exception 'Invalid media'; end if;
  key_path:='incident-ops/'||gen_random_uuid()::text||'.'||suffix;
  insert into humanos_signals_private.incident_files(object_path,incident_id,stage_index,caption,mime,bytes,operator_id)
   values(key_path,p_id,p_stage,trim(coalesce(p_note,'')),p_mime,p_size,auth.uid());
  return jsonb_build_object('path',key_path);
 end if;
 return jsonb_build_object('files',(select coalesce(jsonb_agg(jsonb_build_object('object_path',f.object_path,'reference',f.incident_id,
   'bucket',o.bucket_id,'mime',f.mime,'bytes',f.bytes,'stage',f.stage_index,'note',f.caption,'at',o.created_at,'operator',f.operator_id)
   order by o.created_at desc),'[]')
   from humanos_signals_private.incident_files f join storage.objects o on o.bucket_id='need-evidence' and o.name=f.object_path
   where f.incident_id=p_id and o.metadata->>'mimetype'=f.mime and (o.metadata->>'size')::bigint=f.bytes));
end $$;
revoke all on function public.humanos_incident_files(text,int,text,text,bigint) from public,anon;
grant execute on function public.humanos_incident_files(text,int,text,text,bigint) to authenticated;
