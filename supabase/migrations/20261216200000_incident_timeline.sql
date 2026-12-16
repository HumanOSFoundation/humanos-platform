-- Keep changes which the operational tables would otherwise overwrite.
create table humanos_signals_private.timeline_changes (
 id bigint generated always as identity primary key,
 incident_id text, intake_id bigint, recorded timestamptz not null default clock_timestamp(),
 actor uuid, title text not null, details jsonb not null
);
alter table humanos_signals_private.timeline_changes enable row level security;
revoke all on humanos_signals_private.timeline_changes from public,anon,authenticated;
create index timeline_incident_idx on humanos_signals_private.timeline_changes(incident_id);
create index timeline_intake_idx on humanos_signals_private.timeline_changes(intake_id);

create function humanos_signals_private.capture_operational_change()
returns trigger language plpgsql security definer set search_path = pg_catalog,humanos_signals_private as $$
begin
 case tg_table_name
 when 'reviews' then
   insert into timeline_changes(intake_id,actor,title,details)
    values(new.intake_id,auth.uid(),case when new.status='Converted to Incident' then 'Incident created' else 'Signal review' end,
      jsonb_build_object('Previous',old.status,'Status',new.status));
 when 'incident_locations' then
   insert into timeline_changes(incident_id,actor,title,details,recorded)
    values(old.incident_id,old.confirmed_by,'Previous map location',jsonb_build_object('Latitude',old.latitude,'Longitude',old.longitude),old.confirmed_at);
 when 'signal_priority_suggestions' then
   insert into timeline_changes(intake_id,actor,title,details,recorded)
    values(old.intake_id,old.requested_by,'Previous AI suggestion',jsonb_build_object('Priority',old.priority,'Reason',old.reason),old.generated_at);
 when 'incident_dispatch_plans' then
   insert into timeline_changes(incident_id,actor,title,details)
    values(new.incident_id,coalesce(new.status_updated_by,auth.uid()),'Shipment status',
      jsonb_build_object('Offer',new.resource_reference,'Previous',old.status,'Status',new.status));
 end case;
 return null;
end $$;
revoke all on function humanos_signals_private.capture_operational_change() from public,anon,authenticated;
create trigger track_review after insert or update of status on humanos_signals_private.reviews
 for each row execute function humanos_signals_private.capture_operational_change();
create trigger track_location after update or delete on humanos_signals_private.incident_locations
 for each row execute function humanos_signals_private.capture_operational_change();
create trigger track_priority after update or delete on humanos_signals_private.signal_priority_suggestions
 for each row execute function humanos_signals_private.capture_operational_change();
create trigger track_shipment after update of status on humanos_signals_private.incident_dispatch_plans
 for each row when(old.status is distinct from new.status) execute function humanos_signals_private.capture_operational_change();

-- Existing legs have no recorded timestamp. Do not backdate them.
alter table humanos_signals_private.transport_legs add column planned_on timestamptz,
 add column departed_on timestamptz, add column received_on timestamptz;
alter table humanos_signals_private.transport_legs alter column planned_on set default clock_timestamp();
create function humanos_signals_private.stamp_leg() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if new.departure is distinct from old.departure then new.departed_on:=clock_timestamp(); end if;
 if new.arrival is distinct from old.arrival then new.received_on:=clock_timestamp(); end if;
 return new;
end $$;
create trigger stamp_leg before update of departure,arrival on humanos_signals_private.transport_legs
 for each row execute function humanos_signals_private.stamp_leg();

create function public.humanos_incident_timeline(p_id text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,humanos_signals_private as $$
declare iid bigint; ref text; converted timestamptz;
begin
 perform humanos_signals_private.require_operator();
 select r.intake_id,i.humanos_id,r.updated_at into iid,ref,converted from reviews r
 join public.intake_registry i on i.id=r.intake_id where r.incident_id=p_id and r.status='Converted to Incident';
 if not found then raise exception 'Incident not found'; end if;
 return (
 with edits as (select * from allocation_events where incident_id=p_id),
 plans as (
   select to_jsonb(d) doc from incident_dispatch_plans d where d.incident_id=p_id
   union all select snapshot->'plan' from edits where action='Cancel' and snapshot#>>'{plan,planned_at}' is not null
 ), legs as (
   select to_jsonb(t) doc from transport_legs t where t.incident_id=p_id
   union all select x->'leg' from edits cross join lateral jsonb_array_elements(nullif(snapshot->'route','null')) x where action='Cancel'
 ), events(at_time,actor,title,details) as (
 select submitted_at,null::uuid,'Signal received',jsonb_build_object('Signal',reference,'Request',title,'Location',location_text,'Priority',priority,'Source',intake_source) from inbox where reference=ref
 union all select recorded,actor,title,details from timeline_changes where incident_id=p_id or intake_id=iid
 union all select converted,null,'Incident conversion on file',jsonb_build_object('Signal',ref,'Time source','Last update of the original review. Verification time unavailable.')
 where not exists(select from timeline_changes where intake_id=iid and title='Incident created')
 union all select generated_at,requested_by,'AI suggestion',jsonb_build_object('Priority',priority,'Reason',reason,'Verify',verify) from signal_priority_suggestions where intake_id=iid
 union all select confirmed_at,confirmed_by,'Map location confirmed',jsonb_build_object('Latitude',latitude,'Longitude',longitude) from incident_locations where incident_id=p_id
 union all select created_at,null,'Signal attachment',jsonb_build_object('Type',mime,'Bytes',bytes,'Signal',reference) from signal_media where reference=ref
 union all select o.created_at,f.operator_id,'Incident evidence uploaded',jsonb_build_object('Type',f.mime,'Bytes',f.bytes,'Caption',f.caption,'Stage',f.stage_index)
 from incident_files f join storage.objects o on o.bucket_id='need-evidence' and o.name=f.object_path
 where f.incident_id=p_id and o.metadata->>'mimetype'=f.mime and o.metadata->>'size'=f.bytes::text
 union all select completed_at,completed_by,case when stage_index=10 then 'Incident closed' else 'Stage recorded' end,
 jsonb_build_object('Stage',stage_index,'Reason',closure_reason) from incident_stage_completions where incident_id=p_id
 union all select reviewed_at,operator_id,'Stage verified',jsonb_build_object('Stage',stage_index,'Findings',evidence,'Source',source) from workflow_reviews where incident_id=p_id
 union all select (v->>'reviewed_at')::timestamptz,(v->>'operator_id')::uuid,'Prior review · superseded',
 jsonb_build_object('Stage',v->>'stage_index','Findings',v->>'evidence','Source',v->>'source','Superseded at',at_time)
 from edits cross join lateral jsonb_array_elements(nullif(snapshot->'reviews','null')) v
 union all select e.at_time,e.actor,'Resource · '||e.action,
 jsonb_build_object('Offer',e.resource_reference,'Product',s.title,'Before',e.before_qty,'After',e.after_qty,'Unit',e.unit,'Reported',e.reported_qty,'Reason',e.reason,'Evidence',e.proof)
 from edits e left join inbox s on s.reference=e.resource_reference
 union all select (doc->>'planned_at')::timestamptz,(doc->>'planned_by')::uuid,'Dispatch planned',
 jsonb_build_object('Offer',doc->>'resource_reference','From',doc->>'origin','To',doc->>'destination','Planned date',doc->>'planned_date') from plans
 union all select (n->>'at')::timestamptz,(n->>'by')::uuid,'Dispatch note',jsonb_build_object('Offer',doc->>'resource_reference','Note',n->>'text') from plans cross join lateral jsonb_array_elements(doc->'plan_notes') n
 union all select d.status_updated_at,d.status_updated_by,'Shipment status',jsonb_build_object('Offer',d.resource_reference,'Status',d.status)
 from incident_dispatch_plans d where d.incident_id=p_id and d.status<>'Planned' and not exists(select from timeline_changes t where t.incident_id=p_id and t.title='Shipment status' and t.details->>'Offer'=d.resource_reference and t.details->>'Status'=d.status)
 union all select (doc->>'planned_on')::timestamptz,(doc->>'created_by')::uuid,'Transport stage planned',
 jsonb_build_object('Offer',doc->>'resource_reference','Leg',doc->>'leg','Mode',doc#>>'{details,mode}','From',doc#>>'{details,origin}','To',doc#>>'{details,destination}',
 'Carrier',doc#>>'{details,organization}','Collector',doc#>>'{details,person}','Tracking',doc#>>'{details,tracking}','Estimated departure',doc->>'estimated_departure','ETA',doc->>'eta') from legs
 union all select (doc->>'departure')::timestamptz,(doc->>'departed_by')::uuid,'Actual departure',
 jsonb_build_object('Offer',doc->>'resource_reference','Leg',doc->>'leg','From',doc#>>'{details,origin}','Released by',doc#>>'{details,releasedBy}','Collector',doc#>>'{details,person}','Recorded at',doc->>'departed_on') from legs where doc->>'departure' is not null
 union all select (doc->>'arrival')::timestamptz,(doc->>'received_by')::uuid,'Arrival and handoff',
 jsonb_build_object('Offer',doc->>'resource_reference','Leg',doc->>'leg','To',doc#>>'{details,destination}','Handed to',doc->>'handed_to','Evidence',doc->>'proof','Recorded at',doc->>'received_on') from legs where doc->>'arrival' is not null
 union all select r.occurred_at,r.recorded_by,case when r.kind='dispatch' then 'Dispatch report' when r.confirmed then 'Receipt confirmed' else 'Receipt pending verification' end,
 jsonb_build_object('Offer',r.resource_reference,'Quantity',r.quantity,'Unit',a.unit,'Recorded at',r.recorded_at,'Report',r.id,
 'Released by',r.details->>'releasedBy','Contact person',r.details->>'person','Organization',r.details->>'organization','Location',r.details->>'place','Tracking',r.details->>'tracking','Condition',r.details->>'condition','Evidence',r.details->>'proof','Notes',r.details->>'notes')
 from dispatch_reports r left join incident_resource_assignments a using(incident_id,resource_reference) where r.incident_id=p_id
 )
 select coalesce(jsonb_agg(jsonb_build_object('at',at_time,'actor',actor,'title',title,'details',jsonb_strip_nulls(details))
 order by at_time desc nulls last,title,details),'[]'::jsonb) from events
 );
end $$;
revoke all on function public.humanos_incident_timeline(text) from public,anon;
grant execute on function public.humanos_incident_timeline(text) to authenticated;
