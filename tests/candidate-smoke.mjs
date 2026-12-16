// Run with Node and @electric-sql/pglite 0.6.3 installed in an isolated test environment.
import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const db = new PGlite()
await db.exec(`
create role authenticated; create role anon;
create schema humanos_signals_private;
set search_path=humanos_signals_private,public;
create function require_operator() returns void language plpgsql as $$ begin
if current_setting('test.allowed',true) is distinct from 'yes' then raise exception 'denied'; end if; end $$;
create table public.intake_registry(id int,humanos_id text);
create table signal_archive(intake_id int);
insert into public.intake_registry values(1,'1'),(2,'n');
create table inbox(reference text,kind text,status text,incident_id text,resource_reference text,country text,city text,title text,description text,help_type text,registered_details jsonb,submitted_at timestamptz);
create table resources(reference text, capability_id int);
create table public.capability_items(capability_id int,item_description text,quantity numeric,quantity_unit text,quantity_unit_other text,item_order int);
create table incident_resource_assignments(resource_reference text,offered_quantity numeric,assigned_quantity numeric);
insert into inbox values ('n','Need','Converted to Incident','case',null,'Colombia','Cali','Ibuprofeno','200 cajas','Medical');
insert into inbox select x::text,'Offer',case when x=4 then 'New' else 'Verified' end,null,x::text,
case when x in (2,3) then 'colombia' else 'United States' end,'Cali','offer',null,case when x=3 then 'Medical' else 'Goods or Supplies' end,'{}',now() from generate_series(1,8) x;
insert into resources select x::text,x from generate_series(1,7) x;
insert into public.capability_items select x,case x when 3 then 'other' when 5 then 'thermometers' when 6 then 'ibupro' else 'ibuprofen' end,500,'Individual Units',null,1 from generate_series(1,8) x;
insert into incident_resource_assignments values ('7',500,500);
`)
await db.exec(readFileSync(new URL('../supabase/migrations/20261216100000_international_resource_candidates.sql',import.meta.url),'utf8'))
const search=()=>db.query("select * from public.humanos_find_incident_resource_candidates('case')")
await assert.rejects(search(),/denied/)
await db.exec("set test.allowed='yes'")
const {rows}=await search()
assert.deepEqual(rows.map(r=>r.reference),['2','1','3'])
assert.equal(rows[1].registered_details.Route,'International')
assert.match(rows[1].registered_details.Match,/500 Individual Units/)
await db.exec("update humanos_signals_private.inbox set title='ibuprofen' where kind='Need'")
assert.equal((await search()).rows.length,3)
await db.exec("insert into humanos_signals_private.signal_archive values(1)")
assert.deepEqual((await search()).rows.map(r=>r.reference),['2','3'])
await db.exec("insert into humanos_signals_private.signal_archive values(2)")
assert.equal((await search()).rows.length,0)
await db.close()
console.log('Candidate tests passed')
