// Run with Node and @electric-sql/pglite installed in an isolated test environment.
import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const db=new PGlite()
await db.exec(`
create role anon;create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
create schema humanos_signals_private;
set search_path=humanos_signals_private,public;
create function require_operator() returns void language plpgsql as $$ begin
if current_setting('test.allowed',true) is distinct from 'yes' then raise exception 'denied'; end if; end $$;
create table incident_dispatch_plans(incident_id text,resource_reference text,status text,destination text,primary key(incident_id,resource_reference));
create table incident_stage_completions(incident_id text,stage_index int,completed_by uuid not null,completed_at timestamptz default now());
create table reviews(incident_id text,status text);create table incident_resource_assignments(incident_id text,resource_reference text,assigned_quantity numeric,required_quantity numeric default 20,offered_quantity numeric default 500,unit text default 'units',assigned_at timestamptz default now(),assigned_by uuid);
insert into incident_resource_assignments values ('a','r',20),('b','s',20);
insert into incident_dispatch_plans values ('a','r','Planned'),('b','s','Delivered');
`)
await db.exec(readFileSync(new URL('../supabase/migrations/20261216110000_dispatch_receipts.sql',import.meta.url),'utf8'))

await db.exec(`
create table inbox(reference text,title text,incident_id text,location_text text,kind text,country text,priority text,status text,resource_reference text,registered_details jsonb,submitted_at timestamptz);
create table incident_locations(incident_id text,latitude float,longitude float);
create table signal_archive(intake_id int);
create table public.intake_registry(id int,humanos_id text);
create table signal_priority_suggestions(intake_id int,priority text);
create table resources(reference text,capability_id int);
create table public.capability_items(capability_id int,quantity numeric,quantity_unit text,item_description text,structured_details jsonb);
insert into inbox select 'N'||i,'Water','a'||i,'City','Need','US','HIGH','Converted to Incident',null,'{}',now() from generate_series(1,500)i;
insert into inbox select 'R'||i,'Water',null,'Town','Offer','US',null,'Verified','R'||i,'{}',now() from generate_series(1,100)i;
insert into public.intake_registry select row_number() over(),reference from inbox;
insert into resources select 'R'||i,i from generate_series(1,100)i;
insert into public.capability_items select i,500,'units','water','{}' from generate_series(1,100)i;
insert into incident_resource_assignments values('a1','R1',200);
`)
await db.exec("CREATE OR REPLACE FUNCTION public.humanos_advance_dispatch_plan(p_incident_id text, p_resource_reference text, p_expected_status text)\n RETURNS text\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'pg_catalog'\nAS $function$\r\ndeclare\r\n  target_status text;\r\n  saved_status text;\r\nbegin\r\n  perform humanos_signals_private.require_operator();\r\n  target_status := case p_expected_status when 'Planned' then 'In Transit' when 'In Transit' then 'Delivered' end;\r\n  if target_status is null then raise exception 'Invalid dispatch transition' using errcode = '22023'; end if;\r\n\r\n  update humanos_signals_private.incident_dispatch_plans d\r\n    set status = target_status, status_updated_at = now(), status_updated_by = auth.uid()\r\n    where d.incident_id = p_incident_id and d.resource_reference = p_resource_reference\r\n      and d.status = p_expected_status\r\n    returning d.status into saved_status;\r\n  if not found then\r\n    select d.status into saved_status from humanos_signals_private.incident_dispatch_plans d\r\n      where d.incident_id = p_incident_id and d.resource_reference = p_resource_reference;\r\n    if saved_status is distinct from target_status then\r\n      raise exception 'Dispatch status changed; reload before retrying' using errcode = '40001';\r\n    end if;\r\n  end if;\r\n  return saved_status;\r\nend;\r\n$function$;".replace('status_updated_at = now(), status_updated_by = auth.uid()', 'destination = destination'))
await db.exec(readFileSync(new URL('../supabase/migrations/20261216130000_operations_cycle.sql',import.meta.url),'utf8'))

await db.exec(`
alter table inbox add column help_type text,add column description text,add column region text,add column city text;
alter table public.capability_items add column quantity_unit_other text,add column category text,add column item_order int;
alter table incident_stage_completions add unique(incident_id,stage_index);
insert into reviews values ('a2','Converted to Incident');
insert into incident_stage_completions(incident_id,stage_index,completed_by) select 'a2',i,auth.uid() from generate_series(3,5)i;
update public.capability_items set item_description='Other thing',quantity_unit='boxes' where capability_id=2;
`)
await db.exec("CREATE OR REPLACE FUNCTION public.humanos_find_incident_resource_candidates(p_incident_id text)\n RETURNS SETOF humanos_signals_private.inbox\n LANGUAGE plpgsql\n STABLE SECURITY DEFINER\n SET search_path TO 'pg_catalog'\nAS $function$\ndeclare\n  candidate record;\n  result humanos_signals_private.inbox;\nbegin\n  perform humanos_signals_private.require_operator();\n\n  for candidate in\n    with archived as (\n      select i.humanos_id as reference from public.intake_registry i\n      join humanos_signals_private.signal_archive a on a.intake_id=i.id\n    ), request as (\n      select n.*,\n        ' ' || regexp_replace(regexp_replace(lower(concat_ws(' ',n.title,n.description)),\n          '\\mibuprofeno\\M','ibuprofen','g'), '[^[:alnum:]]+', ' ', 'g') || ' ' as words\n      from humanos_signals_private.inbox n\n      where n.incident_id = p_incident_id and n.kind = 'Need' and n.status = 'Converted to Incident'\n        and not exists (select 1 from archived x where x.reference=n.reference)\n    ), eligible as (\n      select o as offer, o.reference, o.submitted_at,\n        coalesce(nullif(lower(trim(o.country)),'') = nullif(lower(trim(n.country)),''),false) as domestic,\n        nullif(trim(o.country),'') is not null and nullif(trim(n.country),'') is not null as known_country,\n        lower(trim(o.city)) = lower(trim(n.city)) as nearby,\n        nullif(lower(trim(n.help_type)),'') = lower(trim(o.help_type)) or\n          (o.help_type='Goods or Supplies' and nullif(lower(trim(n.help_type)),'') = any(\n            regexp_split_to_array(lower(coalesce(o.description,'')), '[^[:alnum:]]+'))) as category_match,\n        item.products, alloc.balance\n      from request n\n      join humanos_signals_private.inbox o on o.kind='Offer' and o.status='Verified'\n      join humanos_signals_private.resources r on r.reference=o.resource_reference\n      left join lateral (\n        select string_agg(concat_ws(' ',trim(i.item_description),i.quantity,\n                 coalesce(nullif(i.quantity_unit_other,''),i.quantity_unit)), '; ' order by i.item_order) as products\n        from public.capability_items i\n        cross join lateral (\n          select trim(regexp_replace(regexp_replace(lower(i.item_description),\n            '\\mibuprofeno\\M','ibuprofen','g'),'[^[:alnum:]]+',' ','g')) as term\n        ) k\n        where i.capability_id=r.capability_id and length(k.term)>=3\n          and k.term ~ '[[:alpha:]]'\n          and k.term not in ('other','otro','goods','supplies','medical','medical supplies','items','varios','ayuda','help')\n          and strpos(n.words,' ' || k.term || ' ')>0\n      ) item on true\n      left join lateral (\n        select min(a.offered_quantity)-sum(a.assigned_quantity) as balance\n        from humanos_signals_private.incident_resource_assignments a\n        where a.resource_reference=r.reference\n      ) alloc on true\n      where not exists (select 1 from archived x where x.reference=o.reference)\n    )\n    select * from eligible\n    where (products is not null or (domestic and category_match))\n      and (balance is null or balance>0)\n    order by (products is not null) desc, domestic desc, nearby desc nulls last,\n      submitted_at desc nulls last, reference\n    limit 20\n  loop\n    result := candidate.offer;\n    result.registered_details := coalesce(result.registered_details,'{}'::jsonb) ||\n      jsonb_strip_nulls(jsonb_build_object(\n        'Match',coalesce(candidate.products,'Category only'),\n        'Route',case when candidate.domestic then 'Same country' when candidate.known_country then 'International' else 'Confirm country' end,\n        'Before assignment','Confirm the product, available quantity, common unit and delivery arrangements.'\n      ));\n    return next result;\n  end loop;\nend\n$function$;")
await db.exec(readFileSync(new URL('../supabase/migrations/20261216150000_evidence_catalog.sql',import.meta.url),'utf8'))
const list=async()=> (await db.query("select public.humanos_resource_catalog('a2') as items")).rows[0].items
await assert.rejects(list(),/denied/)
await db.exec("set test.allowed='yes'")
assert.equal((await list()).length,100)
const stages=async()=> (await db.query("select * from public.humanos_incident_workflow('a2',null)")).rows
assert.equal((await stages()).length,0)
await assert.rejects(db.query("select public.humanos_incident_workflow('a2',3)"),/evidence/)
const verify=i=>db.query("select public.humanos_stage_review('a2',$1,'Confirmed by field coordinator','Test log')",[i])
await assert.rejects(verify(5),/Stage changed/)
await verify(3);await verify(4)
await assert.rejects(verify(5),/Assign at least/)
const assign=(ref,n,u)=>db.query("select * from public.humanos_incident_assignments('a2',$1,500,500,$2,$3)",[ref,n,u])
await assert.rejects(assign('R1',301,'units'),/exceeds/)
await assign('R1',300,'units')
await assign('R2',460,'boxes')
await assert.rejects(assign('R3',201,'units'),/exceeds/)
await assign('R3',200,'units')
assert.equal((await list()).length,97)
await verify(5);await verify(6)
await assert.rejects(verify(7),/plan/)
assert.equal((await stages()).length,4)
const progress=(await db.query("select * from public.humanos_list_incident_progress() where incident_id='a2'")).rows[0]
assert.equal(progress.completed_stages,7);assert.equal(progress.unit,null)
await db.query("select public.humanos_operations_summary()")

await db.exec(`
create schema storage;
create table storage.objects(bucket_id text,name text,metadata jsonb,created_at timestamptz default now());
alter table storage.objects enable row level security;
grant usage on schema storage,auth,humanos_signals_private to authenticated;
grant select,insert on storage.objects to authenticated;
alter table reviews add column intake_id integer, add unique(incident_id);
create table operators(user_id uuid);
insert into operators values(auth.uid());
update incident_resource_assignments set assigned_by=auth.uid() where assigned_by is null;
`)
await db.exec(readFileSync(new URL('../supabase/migrations/20261216170000_assignment_changes_incident_media.sql',import.meta.url),'utf8'))
const changes=async(ref=null,action=null,amount=null,version=null,status='Reserved',proof=null)=>(await db.query("select public.humanos_assignment_changes('a2',$1,$2,$3,$4,'Test adjustment',$5,$6) events",[ref,action,amount,version,proof,status])).rows[0].events
await db.exec(readFileSync(new URL('../supabase/migrations/20261216183000_assignment_balances.sql',import.meta.url),'utf8'))
const balances=async()=> (await db.query("select public.humanos_assignment_balances('a2') stock")).rows[0].stock
assert.deepEqual((await balances()).R1,{original:500,assigned:300,before:300,available:0,other:200,maximum:300})
assert.equal((await balances()).R3.maximum,200)
let events=await changes()
const v=ref=>events.find(e=>e.ref===ref).id
await assert.rejects(changes('R1','Edit',301,v('R1')),/exceeds/)
const old=v('R1')
events=await changes('R1','Edit',299.998,old)
assert.deepEqual((await balances()).R1,{original:500,assigned:299.998,before:300,available:0.002,other:200,maximum:300})
events=await changes('R1','Edit',120,v('R1'))
assert.equal((await balances()).R1.available,180)
assert.equal(events[0].after,120)
assert.equal((await stages()).length,2)
await assert.rejects(changes('R1','Cancel',null,old),/changed/)
await db.exec("insert into incident_dispatch_plans values('a2','R1','Planned','Test')")
events=await changes('R1','Edit',90,v('R1'),'Planned')
events=await changes('R1','Cancel',null,v('R1'),'Planned')
assert.equal(events[0].after,0)
assert.equal((await balances()).R1,undefined)
assert.equal((await list()).find(x=>x.reference==='R1').available,300)
await assign('R1',150,'units')
assert.equal((await balances()).R1.before,300)
assert.equal((await balances()).R1.available,150)
await db.exec("insert into incident_dispatch_plans values('a2','R2','In Transit','test')")
await assert.rejects(changes('R2','Edit',50,v('R2'),'In Transit'),/locked/)
events=await changes('R2','Return',3,v('R2'),'In Transit','Proof')
assert.equal(events[0].after,460)
await db.exec("insert into incident_dispatch_plans values('a2','R3','Delivered','test');insert into dispatch_reports(incident_id,resource_reference,kind,details,occurred_at,quantity,confirmed,recorded_by) values('a2','R3','receipt','{}',now(),200,true,auth.uid())")
await assert.rejects(changes('R3','Correction',190,v('R3'),'Confirmed'),/supporting/)
events=await changes('R3','Correction',190,v('R3'),'Confirmed','Proof')
assert.equal(events[0].reported,190)
assert.equal(events[0].after,200)
await db.exec("set role authenticated")
const prep=async(mime,size)=>(await db.query("select public.humanos_incident_files('a2',4,'sample',$1,$2) media",[mime,size])).rows[0].media.path
await assert.rejects(prep('text/html',2),/Invalid media/)
await assert.rejects(prep('image/jpeg',52428801),/Invalid media/)
const put=async(path,mime)=>db.query("insert into storage.objects(bucket_id,name,metadata) values('need-evidence',$1,$2)",[path,JSON.stringify({size:20,mimetype:mime})])
await assert.rejects(put('unregistered','image/jpeg'),/row-level/)
for(const mime of ['image/jpeg','video/mp4'])await put(await prep(mime,20),mime)
const files=async()=> (await db.query("select public.humanos_incident_files('a2') media")).rows[0].media.files
assert.equal((await files()).length,2)
await db.exec("reset role;delete from operators;set role authenticated")
assert.equal((await db.query("select * from storage.objects")).rows.length,0)
await db.exec("reset role;set test.allowed='no'")
await assert.rejects(balances(),/denied/)
await db.close()
console.log("PASS: historical balances, editable limits, decimal precision, edits, stale actions, planned cancellation, reallocation, dispatch and receipt locks, private media policies")
