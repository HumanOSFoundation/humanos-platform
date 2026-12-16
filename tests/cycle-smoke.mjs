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
create table incident_resource_assignments(incident_id text,resource_reference text,assigned_quantity numeric,required_quantity numeric default 20,offered_quantity numeric default 500,unit text default 'units',assigned_at timestamptz default now());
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
const summary=async()=> (await db.query('select public.humanos_operations_summary() as data')).rows[0].data
await assert.rejects(summary(),/denied/)
await db.exec("set test.allowed='yes'")
const s=await summary()
assert.equal(s.queue.length,500)
assert.equal(Object.keys(s.inventory).length,100)
assert.equal(s.inventory.R1.available,300)
assert.equal(s.queue[0].matches.length,5)
const action=async(kind,leg=0,data={})=>(await db.query("select public.humanos_transport('a','r',$1,$2,$3) as route",[kind,leg,JSON.stringify(data)])).rows[0].route
const leg={mode:'Road',person:'Demo',phone:'5550001234',license:'TESTONLY',verified:'yes',organization:'A',origin:'A',destination:'B',fromZone:'America/New_York',toZone:'UTC',etd:'2025-01-01T08:00',eta:'2025-01-01T15:00',tracking:'TEST'}
await assert.rejects(action('add',1,{...leg,eta:'2025-01-01T10:00'}),/estimated/)
assert(!JSON.stringify(await action('add',1,leg)).includes('TESTONLY'))
assert.equal((await action('license',1))[0].number,'TESTONLY')
await action('add',2,{...leg,mode:'Sea',origin:'B',destination:'C',etd:'2025-01-02T08:00',eta:'2025-01-03T15:00'})
const move=(actual)=>({actual,custodian:'Demo',proof:'ref'})
await assert.rejects(action('depart',2,move('2025-01-02T08:00')),/handoff/)
await assert.rejects(action('depart',1,move('2099-01-01T08:00')),/actual/)
await action('depart',1,move('2025-01-01T08:00'))
await assert.rejects(db.exec("update incident_dispatch_plans set status='Delivered' where incident_id='a'"),/handoff/)
await action('arrive',1,move('2025-01-01T15:00'))
await action('depart',2,move('2025-01-02T08:00'))
await action('arrive',2,move('2025-01-03T15:00'))
await db.exec("update incident_dispatch_plans set status='Delivered' where incident_id='a'")
await db.exec("insert into incident_stage_completions(incident_id,stage_index,closure_reason) values('a2',10,'Test')")
assert.equal((await summary()).closed.length,1)
assert.equal((await db.query('select * from public.humanos_list_incident_progress()')).rows.length,499)
await db.close()
console.log('PASS: transport, custody, inventory, 500 needs / 100 offers and closure')
