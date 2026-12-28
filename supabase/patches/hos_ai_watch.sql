create extension if not exists pg_cron;
create table hos_center.ai_watch(
 singleton boolean primary key default true check(singleton), checked timestamptz not null,
 pending_receipts int not null, overdue int not null, expiring int not null, critical int not null,
 unposted int not null, candidates int not null, similar_groups int not null
);
alter table hos_center.ai_watch enable row level security;
revoke all on hos_center.ai_watch from public, anon, authenticated;
create function hos_center.scan_watch() returns void language sql security invoker set search_path='' as $$
with data as materialized (select * from hos_center.sources where not archived),
balances as materialized (select * from hos_center.balance),
supply as (select * from balances where kind<>'NEED' and available>0 and (expires is null or expires>=current_date)),
unmet as (select b.* from balances b join hos_center.cases c on c.id=b.case_id where b.kind='NEED' and b.available>0 and not c.closed),
dups as (select kind,event_code,coalesce(city,place),items->0->>'sub' from data where items->0->>'sub' is not null and coalesce(city,place) is not null group by 1,2,3,4 having count(*)>1)
insert into hos_center.ai_watch
select true,now(),
(select count(*) from hos_center.moves where stage in ('receive','issue')),
(select count(*) from hos_center.moves m where m.stage='travel' and (select (a.details->>'eta')::timestamptz from hos_center.audit a where a.move_id=m.id and a.action='plan' order by id desc limit 1)<now()),
(select count(*) from supply where expires<=current_date+7),
(select count(*) from data d where kind='NEED' and urgency='CRITICAL' and not exists(select from hos_center.audit a join hos_center.cases c on c.id=a.case_id where a.intake=d.id and a.action='attach' and c.closed) and
(exists(select from unmet b where b.intake=d.id) or (select count(*) from balances b where b.intake=d.id and b.kind='NEED')<greatest(1,jsonb_array_length(d.items)))),
(select count(*) from hos_center.moves where extra>0 and depot is null),
(select count(*) from unmet n where exists(select from supply s where s.product=n.product and s.unit=n.unit)),
(select count(*) from dups)
on conflict(singleton) do update set checked=excluded.checked,pending_receipts=excluded.pending_receipts,overdue=excluded.overdue,expiring=excluded.expiring,critical=excluded.critical,unposted=excluded.unposted,candidates=excluded.candidates,similar_groups=excluded.similar_groups
$$;
revoke all on function hos_center.scan_watch() from public,anon,authenticated;
create function public.hos_ai_watch() returns jsonb language plpgsql security definer set search_path='' as $$
begin
perform humanos_signals_private.require_operator();
return (select to_jsonb(w)-'singleton' from hos_center.ai_watch w);
end $$;
revoke all on function public.hos_ai_watch() from public,anon;
grant execute on function public.hos_ai_watch() to authenticated;
select hos_center.scan_watch();
select cron.schedule('hos-operations-watch-v1','*/15 * * * *','select hos_center.scan_watch()');
