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
await db.exec(`
create table reviews(incident_id text,status text);
insert into reviews values('a','Converted to Incident'),('b','Converted to Incident');
alter table incident_dispatch_plans add origin text, add planned_date date, add planned_at timestamptz default now(), add planned_by uuid, alter status set default 'Planned';
insert into incident_resource_assignments values ('a','t',10);
CREATE OR REPLACE FUNCTION public.humanos_incident_dispatch_plans(p_incident_id text, p_resource_reference text DEFAULT NULL::text, p_origin text DEFAULT NULL::text, p_destination text DEFAULT NULL::text, p_planned_date date DEFAULT NULL::date)
 RETURNS TABLE(resource_reference text, origin text, destination text, planned_date date, planned_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform humanos_signals_private.require_operator();
  if not exists (
    select 1 from humanos_signals_private.reviews r
    where r.incident_id = p_incident_id and r.status = 'Converted to Incident'
  ) then
    raise exception 'Verified incident not found' using errcode = 'P0002';
  end if;

  if p_resource_reference is not null then
    if p_origin is null or length(btrim(p_origin)) not between 1 and 300
      or p_destination is null or length(btrim(p_destination)) not between 1 and 300
      or p_planned_date is null then
      raise exception 'Enter an origin, destination and planned date' using errcode = '22023';
    end if;

    perform 1 from humanos_signals_private.incident_resource_assignments a
      where a.incident_id = p_incident_id and a.resource_reference = p_resource_reference for update;
    if not found then
      raise exception 'Resource must be assigned to this incident' using errcode = 'P0002';
    end if;

    insert into humanos_signals_private.incident_dispatch_plans
      (incident_id, resource_reference, origin, destination, planned_date, planned_by)
    values (p_incident_id, p_resource_reference, btrim(p_origin), btrim(p_destination), p_planned_date, auth.uid())
    on conflict on constraint incident_dispatch_plans_pkey do nothing;
  end if;

  return query select d.resource_reference, d.origin, d.destination, d.planned_date, d.planned_at
    from humanos_signals_private.incident_dispatch_plans d
    where d.incident_id = p_incident_id order by d.planned_at, d.resource_reference;
end;
$function$
;
`)
await db.exec(readFileSync(new URL('../supabase/migrations/20261216190000_dispatch_plan_notes.sql',import.meta.url),'utf8'))
const call=async args=>(await db.query('select * from public.humanos_dispatch_plans_with_notes('+args+')')).rows
await assert.rejects(call("'a'"),/denied/)
await db.exec("set test.allowed='yes';set role authenticated")
assert.deepEqual((await call("'a'"))[0].plan_notes,[])
const create="'a','t','East','West',current_date,"
await assert.rejects(call(create+"repeat('x',1201)"),/1200/)
await call(create+"'Carga frágil'")
await assert.rejects(call(create+"'duplicate'"),/exists/)
const row=async()=>(await call("'a'")).find(r=>r.resource_reference==='t')
const append="'a','t',p_append=>true,p_note=>'B',p_expected_at=>"
await assert.rejects(call(append+'null'),/changed/)
await db.exec("reset role;update incident_dispatch_plans set status='In Transit' where resource_reference='t';set role authenticated")
const stamp="(select planned_at from public.humanos_dispatch_plans_with_notes('a') where resource_reference='t')"
await call(append+stamp)
assert.deepEqual((await row()).plan_notes.map(n=>n.text),['Carga frágil','B'])
await assert.rejects(call(append.replace("'B'","' '")+stamp),/1200/)
await assert.rejects(call("'b','s',p_append=>true,p_note=>'X',p_expected_at=>(select planned_at from public.humanos_dispatch_plans_with_notes('b'))"),/delivered/)
await db.exec("reset role;insert into incident_stage_completions values('a',10,auth.uid());set role authenticated")
await assert.rejects(call(append+stamp),/Active/)
assert.equal((await row()).plan_notes.length,2)
console.log('PASS dispatch plan notes')
await db.close()
