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
create schema storage;
create table storage.objects(name text,bucket_id text,metadata jsonb,created_at timestamptz);
create table public.intake_registry(id bigint,humanos_id text);
create table allocation_events(id bigint, incident_id text, resource_reference text, action text, before_qty numeric, after_qty numeric, unit text, reason text, proof text, actor uuid, at_time timestamp with time zone, snapshot jsonb, reported_qty numeric);
create table dispatch_reports(id bigint, incident_id text, resource_reference text, kind text, details jsonb, occurred_at timestamp with time zone, quantity numeric, confirmed boolean, recorded_at timestamp with time zone, recorded_by uuid);
create table inbox(reference text, kind text, help_type text, title text, description text, city text, region text, country text, location_text text, priority text, intake_source text, registry_status text, intake_status text, verification_status text, submitted_at timestamp with time zone, status text, incident_id text, registered_details jsonb, resource_reference text);
create table incident_dispatch_plans(incident_id text, resource_reference text, origin text, destination text, planned_date date, planned_by uuid, planned_at timestamp with time zone, status text, status_updated_at timestamp with time zone, status_updated_by uuid, plan_notes jsonb);
create table incident_files(object_path text, incident_id text, stage_index integer, caption text, mime text, bytes bigint, operator_id uuid, prepared_at timestamp with time zone);
create table incident_locations(incident_id text, latitude double precision, longitude double precision, confirmed_by uuid, confirmed_at timestamp with time zone);
create table incident_resource_assignments(incident_id text, resource_reference text, required_quantity numeric, offered_quantity numeric, assigned_quantity numeric, unit text, assigned_by uuid, assigned_at timestamp with time zone);
create table incident_stage_completions(incident_id text, stage_index integer, completed_at timestamp with time zone, completed_by uuid, closure_reason text);
create table reviews(intake_id bigint, status text, incident_id text, updated_at timestamp with time zone);
create table signal_media(reference text, bucket text, object_path text, mime text, bytes bigint, created_at timestamp with time zone);
create table signal_priority_suggestions(intake_id bigint, priority text, reason text, verify text, generated_at timestamp with time zone, requested_by uuid);
create table transport_legs(id bigint, incident_id text, resource_reference text, leg integer, details jsonb, estimated_departure timestamp with time zone, eta timestamp with time zone, departure timestamp with time zone, arrival timestamp with time zone, handed_to text, proof text, created_by uuid, departed_by uuid, received_by uuid);
create table workflow_reviews(incident_id text, stage_index integer, evidence text, source text, operator_id uuid, reviewed_at timestamp with time zone);
insert into public.intake_registry values(1,'N1'),(2,'N2');
insert into reviews values(1,'Converted to Incident','a',now());
insert into inbox(reference,submitted_at) values('N1',now());
insert into allocation_events(incident_id,action,at_time,snapshot) values('a','Edit',now(),'{"reviews":null}'),('b','Cancel',now(),null);
insert into transport_legs(incident_id,leg,details) values('a',1,'{"phone":"secret","license":"secret"}');
`)
await db.exec(readFileSync(new URL('../supabase/migrations/20261216200000_incident_timeline.sql',import.meta.url),'utf8'))
const read=async id=>(await db.query('select public.humanos_incident_timeline($1) as events',[id])).rows[0].events
await assert.rejects(read('a'),/denied/)
await db.exec(`set test.allowed='yes';
insert into reviews values(2,'Verified',null,now());
update reviews set incident_id='b',status='Converted to Incident' where intake_id=2;
insert into incident_dispatch_plans(incident_id,resource_reference,status,plan_notes) values('a','R','Planned','[{"text":"Fragile"}]');
update incident_dispatch_plans set status='In Transit';
update incident_dispatch_plans set status='Delivered';
update transport_legs set departure=now(),arrival=now();
insert into dispatch_reports(incident_id,kind,confirmed,details,occurred_at) values('a','receipt',true,'{"contact":"secret"}',now());
insert into incident_files(incident_id,object_path,mime,bytes) values('a','media','image/png',2),('a','incomplete','image/png',2);
insert into storage.objects values('media','need-evidence','{"size":2,"mimetype":"image/png"}',now());
set role anon;`)
await assert.rejects(read('a'),/permission denied/)
await db.exec('reset role; set role authenticated')
await assert.rejects(read('missing'),/not found/)
const events=await read('a')
assert.equal(events.filter(e=>e.title==='Shipment status').length,2)
assert.equal(events.filter(e=>e.title==='Incident evidence uploaded').length,1)
assert(events.find(e=>e.title==='Actual departure').details['Recorded at'])
assert.equal(events.find(e=>e.title==='Transport stage planned').at,null)
assert(events.some(e=>e.title==='Receipt confirmed'))
assert(!JSON.stringify(events).match(/secret|Cancel|incomplete/))
assert.equal((await read('b')).filter(e=>e.title==='Incident created').length,1)
assert.deepEqual(events,await read('a'))
console.log('PASS timeline')
await db.close()
