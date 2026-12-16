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
create table incident_dispatch_plans(incident_id text,resource_reference text,status text,primary key(incident_id,resource_reference));
create table incident_stage_completions(incident_id text,stage_index int);
create table incident_resource_assignments(incident_id text,resource_reference text,assigned_quantity numeric);
insert into incident_resource_assignments values ('a','r',20),('b','s',20);
insert into incident_dispatch_plans values ('a','r','Planned'),('b','s','Delivered');
`)
await db.exec(readFileSync(new URL('../supabase/migrations/20261216110000_dispatch_receipts.sql',import.meta.url),'utf8'))
const report=(kind,details,prev=0,id='a',ref='r')=>db.query('select * from public.humanos_dispatch_reports($1,$2,$3,$4,$5)',[id,ref,kind,JSON.stringify(details),prev])
const close=()=>db.exec("insert into incident_stage_completions values ('a',10)")
const move=()=>db.exec("update incident_dispatch_plans set status='In Transit' where incident_id='a'")
const sent={person:'Carrier A',organization:'Org',place:'Depot',releasedBy:'Staff',tracking:'REF',time:'2025-01-01T12:00:00Z',quantity:'20'}
const receipt={person:'Receiver',organization:'Clinic',place:'Site',time:'2025-01-02T12:00:00Z',quantity:'20',proof:'Receipt 123',condition:'Good',verified:'yes'}
await assert.rejects(report('dispatch',sent),/denied/)
await db.exec("set test.allowed='yes'")
await assert.rejects(move(),/details first/)
await assert.rejects(close(),/Confirm all/)
await assert.rejects(report('dispatch',{...sent,quantity:'24'}),/Invalid time or quantity/)
await assert.rejects(report('receipt',receipt,0,'b','s'),/Check delivery/)
assert.equal((await report('dispatch',sent,0,'b','s')).rows[0].confirmed,false)
let first=(await report('dispatch',sent)).rows[0].report_id
await move()
await assert.rejects(report('receipt',receipt,first),/Check delivery/)
await db.exec("update incident_dispatch_plans set status='Delivered' where incident_id='a'")
await assert.rejects(report('receipt',{...receipt,proof:''},first),/Missing proof/)
await assert.rejects(report('receipt',{...receipt,time:sent.time.replace('2025','2024')},first),/Check delivery/)
let partial=(await report('receipt',{...receipt,condition:'Damaged',quantity:'12',notes:'Damaged'},first)).rows[0]
assert.equal(partial.confirmed,false)
await assert.rejects(close(),/Confirm all/)
await assert.rejects(report('receipt',receipt,first),/Report changed/)
let done=(await report('receipt',receipt,partial.report_id)).rows
assert.equal(done.length,3)
assert.equal(done[0].confirmed,true)
await close()
await assert.rejects(db.exec("insert into incident_resource_assignments values('a','r2',4)"),/Incident closed/)
await db.exec("insert into incident_stage_completions values ('unassigned',10)")
await db.close()
console.log('Dispatch and receipt tests passed')
