do $$ begin if (select md5(prosrc) from pg_proc where oid='hos_center.console(jsonb)'::regprocedure) is distinct from '40c4665f2972d8a952bcc5fe5a738aed' then raise exception 'Review workflow changes';end if;end $$;
create or replace function hos_center.console(p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare k text:=p->>'action';r hos_center.sources; l hos_center.balance; o hos_center.balance;m hos_center.moves; c hos_center.cases; it jsonb; raw jsonb; n numeric; more numeric; actor_id uuid:=auth.uid(); d jsonb:=p->'fields'; pos int; receipt bigint; proposal hos_center.audit; prior hos_center.lines; proposed jsonb;
begin
perform humanos_signals_private.require_operator();
if actor_id is null then raise exception 'Operator required';end if;
if k='read' then return hos_center.snapshot();end if;
if k='detail' then
select * into strict r from hos_center.sources where id=(p->>'id')::bigint;
select coalesce((select detail from humanos_signals_private.need_submission_v2 where intake_id=r.id),(select payload from humanos_signals_private.offers_v2 where intake_id=r.id)) into raw;
return jsonb_build_object('ref',r.ref,'original',raw,'sections',case when raw is null then (select sections from public.humanos_get_full_submission(r.ref) limit 1) end);
end if;
perform pg_advisory_xact_lock(192637221);
if exists(select 1 from hos_center.audit where token=(p->>'token')::uuid) then return hos_center.snapshot();end if;
if (p->>'rev')::bigint is distinct from (select coalesce(max(id),0) from hos_center.audit) then raise exception 'STALE';end if;
if jsonb_typeof(d) is distinct from 'object' or length(d::text)>10000 or (k is distinct from 'attach' and nullif(trim(d->>'note'),'') is null) then raise exception 'NOTE';end if;
if exists(select 1 from jsonb_each_text(d) v where v.key like 'proof%' and not exists(select 1 from storage.objects so where so.bucket_id='hos-ops-evidence' and so.name=v.value and split_part(so.name,'/',1)=actor_id::text)) then raise exception 'PROOF';end if;
if p->>'id' is not null then select * into strict r from hos_center.sources where id=(p->>'id')::bigint and not archived and not incomplete;end if;
if p->>'caseId' is not null then select * into strict c from hos_center.cases where id=(p->>'caseId')::bigint and not closed;end if;
if k='attach' and c.id is not null and r.kind='NEED' then
 if exists(select 1 from hos_center.cases where source=r.id and id<>c.id)
 or exists(select 1 from hos_center.audit where action='attach' and intake=r.id)
 or exists(select 1 from hos_center.lines where intake=r.id and case_id is not null)
 then raise exception 'CASE'; end if;
 update hos_center.lines set case_id=c.id where intake=r.id and kind='NEED' and case_id is null;
 d:=jsonb_strip_nulls(jsonb_build_object('note',nullif(trim(d->>'note'),''),'caseId',c.id));
elsif k='create' and not exists(select 1 from hos_center.audit where action='attach' and intake=r.id) and r.kind='NEED' and not exists(select 1 from hos_center.lines where intake=r.id and case_id is not null) then
insert into hos_center.cases(source) values(r.id) returning * into c;
elsif k in ('confirm_source','propose_need','approve_need','reject_need') then
 if r.kind is distinct from 'NEED' or c.id is null or not exists (select 1 from hos_center.audit a where a.intake=r.id and a.case_id=c.id and a.action='attach') then raise exception 'LINK_FIRST';end if;
 pos:=(p->>'pos')::int;
 it:=r.items->pos;
 if pos is null or pos<0 or jsonb_typeof(it) is distinct from 'object' or p->'original' is distinct from it or p->'locations' is distinct from coalesce(r.locations,'[]'::jsonb) then raise exception 'STALE';end if;
 if nullif(regexp_replace(d->>'note','[[:space:]]','','g'),'') is null or jsonb_typeof(d->'note') is distinct from 'string' then raise exception 'NOTE';end if;
 select * into proposal from hos_center.audit a where a.intake=r.id and a.case_id=c.id and a.action='propose_need' and a.details->>'position'=pos::text and not exists(select from hos_center.audit j where j.action in ('approve_need','reject_need') and j.details->>'proposal'=a.id::text) order by a.id desc limit 1;
 select * into prior from hos_center.lines v where v.intake=r.id and v.pos=(p->>'pos')::int;
 raw:=jsonb_build_object('reference',r.ref,'position',pos,'original',it,'locations',coalesce(r.locations,'[]'::jsonb),'previous',case when prior.id is not null then jsonb_build_object('product',prior.product,'unit',prior.unit,'qty',prior.qty,'location',prior.location) end);
 if prior.id is not null and exists(select from hos_center.moves where demand=prior.id and stage<>'cancel') then raise exception 'ALLOCATED';end if;
 if k in ('approve_need','reject_need') then
  if proposal.id is null or proposal.id is distinct from (p->>'proposal')::bigint or actor_id=proposal.actor or not (proposal.details @> raw) then raise exception 'REVIEW';end if;
  proposed:=proposal.details->'proposed';
  raw:=raw||jsonb_build_object('proposal',proposal.id,'submittedBy',proposal.actor,'reason',proposal.details->>'note');
 elsif proposal.id is not null then raise exception 'PENDING';
 elsif k='confirm_source' then
  if prior.id is not null or exists(select from hos_center.audit a where a.intake=r.id and a.action=k and a.details->>'position'=pos::text) then raise exception 'ALREADY';end if;
 elsif d->>'changeField' is not null then
  if prior.id is not null or nullif(trim(d->>'newValue'),'') is null or length(d->>'newValue')>500 or jsonb_typeof(d->'newValue') is distinct from 'string'
   or not (d->>'changeField'=any(array['persons','duration','location','category','sub','request','range']) or it ? (d->>'changeField')) then raise exception 'ITEM';end if;
  proposed:=jsonb_build_object('changeField',d->>'changeField','newValue',trim(d->>'newValue'));
  if exists(select from hos_center.audit a where a.intake=r.id and a.action='approve_need' and a.details->>'position'=pos::text and a.details->'proposed'->>'changeField'=d->>'changeField') then
    proposed:=proposed||jsonb_build_object('oldValue',(select a.details->'proposed'->>'newValue' from hos_center.audit a where a.intake=r.id and a.action='approve_need' and a.details->>'position'=pos::text and a.details->'proposed'->>'changeField'=d->>'changeField' order by a.id desc limit 1));
  end if;
 else
  n:=(d->>'qty')::numeric;
  if n is null or n not between 0.001 and 1000000000 or n<>round(n,3) or nullif(trim(d->>'product'),'') is null or nullif(trim(d->>'unit'),'') is null or nullif(trim(d->>'location'),'') is null then raise exception 'ITEM';end if;
  proposed:=jsonb_build_object('product',trim(d->>'product'),'unit',trim(d->>'unit'),'qty',n,'location',trim(d->>'location'));
  if proposed=raw->'previous' then raise exception 'UNCHANGED';end if;
 end if;
 if k='approve_need' and not (proposed ? 'changeField') then
  insert into hos_center.lines(intake,pos,kind,product,unit,qty,location,case_id)
  values(r.id,pos,'NEED',proposed->>'product',proposed->>'unit',(proposed->>'qty')::numeric,proposed->>'location',c.id)
  on conflict on constraint lines_intake_pos_key do update set product=excluded.product,unit=excluded.unit,qty=excluded.qty,location=excluded.location
  returning id into receipt;
 end if;
 select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into d from jsonb_each(d) where key='note' or key like 'proof%';
 d:=d||raw||jsonb_build_object('proposed',proposed);
elsif k='verify' and r.kind='CAPABILITY' then
pos:=(p->>'pos')::integer;
if pos<0 or pos is null then raise exception 'ITEM';end if;
it:=r.items->pos;
if it is null or coalesce((it->>'shared')::boolean,false) or nullif(trim(d->>'product'),'') is null or nullif(trim(d->>'unit'),'') is null or nullif(trim(d->>'location'),'') is null then raise exception 'ITEM';end if;
if (it->>'product' is not null and it->>'product'<>'other' and it->>'product'<>d->>'product') or (it->>'unit' is not null and it->>'unit'<>'other' and it->>'unit'<>d->>'unit') then raise exception 'SOURCE';end if;
n:=(d->>'qty')::numeric;
if n is null or n not between 0.001 and 1000000000 or n<>round(n,3) or n> (it->>'declared')::numeric then raise exception 'AMOUNT';end if;
if c.id is not null and exists(select 1 from hos_center.cases cc where cc.source=r.id and cc.id<>c.id and not exists(select 1 from hos_center.lines where case_id=cc.id and intake=cc.source)) then raise exception 'CASE';end if;
if r.kind='CAPABILITY' and c.id is not null then raise exception 'CASE';end if;
insert into hos_center.lines(intake,pos,kind,product,unit,qty,location,case_id,expires) values(r.id,pos,r.kind,trim(d->>'product'),trim(d->>'unit'),n,trim(d->>'location'),c.id,(it->>'expires')::date) returning id into receipt;
elsif k='assign' then
if exists(select from hos_center.lines v join hos_center.audit a on a.intake=v.intake and a.action='propose_need' and a.details->>'position'=v.pos::text where v.id=(p->>'line')::bigint and not exists(select from hos_center.audit j where j.action in ('approve_need','reject_need') and j.details->>'proposal'=a.id::text)) then raise exception 'PENDING';end if;
select * into strict l from hos_center.balance where id=(p->>'line')::bigint and kind='NEED' and case_id is not null;
select * into strict c from hos_center.cases where id=l.case_id and not closed;
select * into strict o from hos_center.balance where id=(p->>'offer')::bigint and kind in ('CAPABILITY','STOCK') and (expires is null or expires>=current_date);
n:=(d->>'qty')::numeric;
if n is null or n<=0 or n<>round(n,3) or n>least(l.available,o.available) or l.unit<>o.unit or (l.product<>o.product and nullif(trim(d->>'exception'),'') is null) then raise exception 'BALANCE';end if;
insert into hos_center.moves(demand,supply,qty,origin) values(l.id,o.id,n,o.location) returning * into m;
elsif k='close' and c.id is not null then
if exists(
 select 1 from hos_center.audit a left join hos_center.sources s on s.id=a.intake
 where a.action='attach' and a.case_id=c.id and (s.id is null or s.archived or s.incomplete
 or coalesce(jsonb_array_length(s.items),0)=0
 or jsonb_array_length(s.items)<>(select count(*) from hos_center.lines v where v.intake=a.intake and v.case_id=c.id)))
 or not exists(select 1 from hos_center.lines where case_id=c.id and intake=c.source) or exists(select 1 from hos_center.balance where case_id=c.id and received<>qty) or exists(select 1 from hos_center.sources x where (x.id=c.source or x.id in (select intake from hos_center.lines where case_id=c.id)) and (x.items is null or jsonb_array_length(x.items)<>(select count(*) from hos_center.lines where intake=x.id and case_id is not null))) then raise exception 'PENDING';end if;
update hos_center.cases set closed=true where id=c.id;
elsif k='note' and (c.id is not null or r.id is not null) then null;
else
select * into strict m from hos_center.moves where id=(p->>'move')::bigint;
select * into strict l from hos_center.balance where id=m.demand;
select * into strict o from hos_center.balance where id=m.supply;
select * into strict c from hos_center.cases where id=l.case_id;
if c.closed and k<>'deposit' then raise exception 'CLOSED';end if;
n:=(d->>'qty')::numeric;
if k='edit' and m.stage='plan' and m.leg=1 and n>=0 and n<=m.qty+least(l.available,o.available) and n=round(n,3) then
d:=d||jsonb_build_object('before',m.qty);if n=0 then m.stage:='cancel';else m.qty:=n;end if;
elsif k='plan' and m.stage='plan' and nullif(trim(d->>'destination'),'') is not null and trim(d->>'destination')<>m.origin and d->>'stop' in ('final','intermediate') and nullif(trim(d->>'driver'),'') is not null and nullif(trim(d->>'carrier'),'') is not null and nullif(trim(d->>'phone'),'') is not null and nullif(trim(d->>'vehicle'),'') is not null and (d->>'eta')::timestamptz>(d->>'departure')::timestamptz then
m.destination:=trim(d->>'destination');m.final_stop:=d->>'stop'='final';m.stage:='send';
elsif k='send' and m.stage='send' and n=m.qty and nullif(trim(d->>'collector'),'') is not null and nullif(trim(d->>'released'),'') is not null then
more:=coalesce((d->>'extra')::numeric,0);
if more<0 or more>o.available or more<>round(more,3) or more>0 and (m.leg<>1 or o.kind='STOCK' or nullif(trim(d->>'warehouse'),'') is null) or o.expires<current_date then raise exception 'STOCK';end if;
if m.leg=1 then m.extra:=more;end if;m.stage:='travel';
elsif k='track' and m.stage='travel' and nullif(trim(d->>'location'),'') is not null then null;
elsif k='deliver' and m.stage='travel' and n=m.qty and nullif(trim(d->>'receiver'),'') is not null then
d:=d||jsonb_build_object('leg',m.leg,'destination',m.destination);if m.final_stop then m.stage:='receive';else m.leg:=m.leg+1;m.origin:=m.destination;m.destination:=null;m.final_stop:=null;m.stage:='plan';end if;
elsif k='receive' and m.stage in ('receive','issue') and n between 0 and m.qty and nullif(trim(d->>'receiver'),'') is not null then
m.stage:=case when n=m.qty and d->>'condition'='ok' then 'done' else 'issue' end;
elsif k='deposit' and m.extra>0 and m.depot is null and n=m.extra and nullif(trim(d->>'warehouse'),'') is not null and nullif(trim(d->>'receiver'),'') is not null then
m.depot:=trim(d->>'warehouse');
insert into hos_center.lines(intake,pos,kind,product,unit,qty,location,expires) values(o.intake,-m.id,'STOCK',o.product,o.unit,m.extra,m.depot,o.expires) returning id into receipt;
else raise exception 'INVALID_TRANSITION';end if;
update hos_center.moves set qty=m.qty,stage=m.stage,leg=m.leg,origin=m.origin,destination=m.destination,final_stop=m.final_stop,extra=m.extra,depot=m.depot where id=m.id;
end if;
insert into hos_center.audit(token,actor,action,intake,case_id,line_id,move_id,details) values((p->>'token')::uuid,actor_id,k,r.id,c.id,coalesce(receipt,l.id),m.id,d);
return hos_center.snapshot();
end $$;
