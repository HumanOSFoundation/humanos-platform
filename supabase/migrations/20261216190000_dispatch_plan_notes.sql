alter table humanos_signals_private.incident_dispatch_plans
  add column plan_notes jsonb not null default '[]'::jsonb;

create function public.humanos_dispatch_plans_with_notes(
 p_incident_id text, p_resource_reference text default null,
 p_origin text default null, p_destination text default null, p_planned_date date default null,
 p_note text default null, p_append boolean default false, p_expected_at timestamptz default null
) returns table(resource_reference text, origin text, destination text, planned_date date, planned_at timestamptz, plan_notes jsonb)
language plpgsql security definer set search_path = pg_catalog as $$
declare
 note_text text := nullif(btrim(p_note, E' \r\n\t'),'');
begin
 perform humanos_signals_private.require_operator();
 if p_resource_reference is not null then
   perform 1 from humanos_signals_private.reviews r where r.incident_id=p_incident_id and r.status='Converted to Incident' for update;
   if not found or exists(select from humanos_signals_private.incident_stage_completions c where c.incident_id=p_incident_id and c.stage_index=10)
     then raise exception 'Active incident required'; end if;
   if length(note_text)>1200 or (p_append and note_text is null) then raise exception 'Enter a note of up to 1200 characters'; end if;
   if not coalesce(p_append,false) then
     perform 1 from humanos_signals_private.incident_resource_assignments a where a.incident_id=p_incident_id and a.resource_reference=p_resource_reference for update;
     if exists(select from humanos_signals_private.incident_dispatch_plans d where d.incident_id=p_incident_id and d.resource_reference=p_resource_reference)
       then raise exception 'Plan already exists. Reload to view it.'; end if;
     perform public.humanos_incident_dispatch_plans(p_incident_id,p_resource_reference,p_origin,p_destination,p_planned_date);
   end if;
   if note_text is not null then
     update humanos_signals_private.incident_dispatch_plans d
       set plan_notes=d.plan_notes || jsonb_build_array(jsonb_build_object('text',note_text,'at',clock_timestamp(),'by',auth.uid()))
       where d.incident_id=p_incident_id and d.resource_reference=p_resource_reference
       and d.status in ('Planned','In Transit') and (not coalesce(p_append,false) or d.planned_at=p_expected_at);
     if not found then raise exception 'Plan changed or delivered. Reload to check it.'; end if;
   end if;
 elsif p_append or note_text is not null then
   raise exception 'Select a dispatch plan';
 else
   perform public.humanos_incident_dispatch_plans(p_incident_id);
 end if;
 return query select d.resource_reference,d.origin,d.destination,d.planned_date,d.planned_at,d.plan_notes
   from humanos_signals_private.incident_dispatch_plans d where d.incident_id=p_incident_id order by d.planned_at,d.resource_reference;
end;
$$;
revoke all on function public.humanos_dispatch_plans_with_notes(text,text,text,text,date,text,boolean,timestamptz) from public,anon;
grant execute on function public.humanos_dispatch_plans_with_notes(text,text,text,text,date,text,boolean,timestamptz) to authenticated;
