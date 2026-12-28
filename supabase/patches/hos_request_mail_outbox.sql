-- HumanOS case mail. Install without activation; enable only after worker verification.
-- pg_net transports only a one-time wake signal (no addresses, message contents or API keys).
create extension if not exists pg_net with schema extensions;
create schema hos_case_mail;
revoke all on schema hos_case_mail from public,anon,authenticated,service_role;
grant usage on schema hos_case_mail to service_role;
create table hos_case_mail.config(singleton boolean primary key default true check(singleton),start_id bigint not null,endpoint text not null check(endpoint ~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/hos-case-mail$'),enabled boolean not null default false);
create table hos_case_mail.outbox(
 id uuid primary key default gen_random_uuid(), event_id bigint not null, intake bigint not null, cid bigint not null,
 kind text not null check(kind in ('attach','close')), reference text not null, lang text not null,
 recipient text, state text not null check(state in ('queued','sending','accepted','no_email','check_contact','failed')),
 queued_at timestamptz not null default now(), first_attempt timestamptz, due timestamptz not null default now(), attempts integer not null default 0,
 lease uuid, accepted_at timestamptz, provider_id uuid, problem text,
 unique(cid,intake,kind), check((cid>0 and intake>0 and event_id>0) or (cid=0 and intake=0 and event_id=0 and reference='HOS-N-DEMO-001'))
);
create index mail_due on hos_case_mail.outbox(due) where state in ('queued','sending');
create table hos_case_mail.wake(digest bytea primary key,expires timestamptz not null);
alter table hos_case_mail.config enable row level security;
alter table hos_case_mail.outbox enable row level security;
alter table hos_case_mail.wake enable row level security;
revoke all on all tables in schema hos_case_mail from public,anon,authenticated,service_role;

-- A closed case may have many attached requests. Each is addressed separately.
create function hos_case_mail.collect() returns void language sql security invoker set search_path='' as $$
with events as (
 select a.id event_id, a.case_id cid, a.intake, a.action kind
 from hos_center.audit a join hos_case_mail.config cfg on cfg.enabled and a.id>cfg.start_id
 where a.action='attach'
 union all
 select c.id,c.case_id,a.intake,c.action
 from hos_center.audit c join hos_case_mail.config cfg on cfg.enabled and c.id>cfg.start_id
 join hos_center.audit a on a.action='attach' and a.case_id=c.case_id and a.id<c.id
 join hos_center.cases k on k.id=c.case_id and k.closed
 where c.action='close'
), wanted as (
 select e.*,r.humanos_id,coalesce(p.lang,'both') lang,ct.address,
 case when ct.n>1 or p.n>1 then 'check_contact'
      when ct.address is null then 'no_email'
      when length(ct.address)>254 or ct.address !~ '^[^@,;<>[:space:]]+@[^@,;<>[:space:]]+[.][^@,;<>[:space:]]+$'
       or (v.detail is not null and (p.n<>1 or lower(ct.address) is distinct from lower(p.address))) then 'check_contact'
      else 'queued' end state
 from events e join public.intake_registry r on r.id=e.intake and r.intake_type='NEED'
 left join humanos_signals_private.need_submission_v2 v on v.intake_id=e.intake
 left join lateral (select count(*) n,min(nullif(trim(contact_email),'')) address from public.intake_contacts where intake_id=e.intake) ct on true
 left join lateral (select count(*) n,min(nullif(trim(x->>'email'),'')) address,
 min(case x->>'language' when 'language-01' then 'es' when 'language-02' then 'en' else 'both' end) lang
 from jsonb_array_elements(case when jsonb_typeof(v.detail->'contacts')='array' then v.detail->'contacts' else '[]'::jsonb end) x where x->>'role'='primary') p on true
 where not exists(select 1 from hos_case_mail.outbox b where (b.cid,b.intake,b.kind)=(e.cid,e.intake,e.kind))
)
insert into hos_case_mail.outbox(event_id,cid,intake,kind,reference,lang,recipient,state)
 select event_id,cid,intake,kind,humanos_id,lang,case when state='queued' then address end,state from wanted
 on conflict(cid,intake,kind) do nothing
$$;

-- Single-use wake nonce. No reusable credential or email is sent through pg_net.
create function hos_case_mail.tick() returns void language plpgsql security invoker set search_path='' as $$
declare secret text:=gen_random_uuid()::text; endpoint_url text;
begin
 if not pg_try_advisory_xact_lock(209872468) then return;end if;
 select endpoint into strict endpoint_url from hos_case_mail.config;
 perform hos_case_mail.collect();
 delete from hos_case_mail.wake where expires<=now();
 update hos_case_mail.outbox set state='failed',problem='review',recipient=null,lease=null
 where state in ('queued','sending') and due<=now() and (first_attempt<now()-interval '20 hours' or attempts>=8);
 if exists(select 1 from hos_case_mail.outbox where state in ('queued','sending') and due<=now()) then
 insert into hos_case_mail.wake values(sha256(convert_to(secret,'UTF8')),now()+interval '90 seconds');
 perform net.http_post(url:=endpoint_url,headers:='{"Content-Type":"application/json"}'::jsonb, body:=jsonb_build_object('token',secret),timeout_milliseconds:=55000);
 end if;
end $$;

create function hos_case_mail.exchange(p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p->>'op'='claim' then
 delete from hos_case_mail.wake where digest=sha256(convert_to(p->>'token','UTF8')) and expires>clock_timestamp();
 if not found then raise exception 'Invalid wake' using errcode='42501';end if;
 with batch as (
 select q.id from hos_case_mail.outbox q where state in ('queued','sending') and due<=now()
 and attempts<8 and (first_attempt is null or first_attempt>=now()-interval '20 hours')
 and not exists(select 1 from hos_case_mail.outbox prev where q.kind='close' and prev.kind='attach' and prev.intake=q.intake and prev.cid=q.cid and prev.state in ('queued','sending'))
 order by due,event_id,id for update skip locked limit 15
 ), taken as (
 update hos_case_mail.outbox q set state='sending',attempts=attempts+1,lease=gen_random_uuid(),
 due=now()+interval '4 minutes',first_attempt=coalesce(first_attempt,now()) from batch where q.id=batch.id
 returning q.id,q.lease,q.recipient,q.reference,q.cid,q.lang,q.kind
 ) select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) into result from taken t;
 return result;
 elsif p->>'op'='ack' then
 update hos_case_mail.outbox set state=case when p->>'provider' is not null then 'accepted' when attempts>=8 or p->>'permanent'='true' then 'failed' else 'queued' end,
 provider_id=(p->>'provider')::uuid,accepted_at=case when p->>'provider' is not null then now() end,
 problem=case when p->>'provider' is null then left(coalesce(p->>'error','unknown'),40) end,
 recipient=case when p->>'provider' is null and attempts<8 and p->>'permanent' is distinct from 'true' then recipient end,
 due=now()+make_interval(mins=>least(120,1<<(attempts-1))),lease=null
 where id=(p->>'id')::uuid and lease=(p->>'lease')::uuid and state='sending';
 if not found then raise exception 'Stale lease';end if;
 return 'true'::jsonb;
 end if;
 raise exception 'Invalid action';
end $$;
create function public.hos_case_mail_exchange(p jsonb) returns jsonb language sql security invoker set search_path='' as $$select hos_case_mail.exchange(p)$$;
revoke all on all functions in schema hos_case_mail from public,anon,authenticated,service_role;
revoke all on function public.hos_case_mail_exchange(jsonb) from public,anon,authenticated;
grant execute on function hos_case_mail.exchange(jsonb),public.hos_case_mail_exchange(jsonb) to service_role;

create function hos_center.request_notice_status(request_id bigint) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform humanos_signals_private.require_operator();
 return (select coalesce(jsonb_agg(jsonb_build_object('kind',b.kind,'case_id',b.cid,'state',b.state,'at',coalesce(b.accepted_at,b.queued_at)) order by b.event_id),'[]'::jsonb)
 from hos_case_mail.outbox b where b.intake=request_id and b.cid>0);
end $$;
create function public.hos_request_notice_status(request_id bigint) returns jsonb language sql stable security invoker set search_path='' as $$select hos_center.request_notice_status(request_id)$$;
revoke all on function hos_center.request_notice_status(bigint),public.hos_request_notice_status(bigint) from public,anon;
grant execute on function hos_center.request_notice_status(bigint),public.hos_request_notice_status(bigint) to authenticated;
