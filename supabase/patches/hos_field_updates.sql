create table hos_center.ambassadors(uid uuid primary key references auth.users(id), display_name text not null check(length(trim(display_name))>0),enabled boolean not null default true);
create table hos_center.ambassador_cases(uid uuid references hos_center.ambassadors, cid bigint not null, assigned timestamptz default now(), primary key(uid,cid));
create table hos_center.field_updates(id uuid primary key, cid bigint not null, author uuid not null references hos_center.ambassadors, author_name text not null, posted timestamptz not null default clock_timestamp(), body text not null check(length(trim(body)) between 1 and 4000), files text[] not null);
create index field_case_time on hos_center.field_updates(cid,posted desc);
alter table hos_center.ambassadors enable row level security;
alter table hos_center.ambassador_cases enable row level security;
alter table hos_center.field_updates enable row level security;
revoke all on hos_center.ambassadors,hos_center.ambassador_cases,hos_center.field_updates from public,anon,authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('hos-field','hos-field',false,52428800,array['image/jpeg','image/png','image/webp','image/heic','video/mp4','video/quicktime','video/webm']);
create function hos_center.field_access(path text,writing boolean) returns boolean language sql security definer stable set search_path='' as $$
 select auth.uid() is not null and case when writing then
 not hos_center.is_staff() and path ~ '^[0-9]+/[a-f0-9-]{36}/[a-f0-9-]{36}[.](jpg|png|webp|heic|mp4|mov|webm)$' and split_part(path,'/',2)=auth.uid()::text and exists(select from hos_center.ambassador_cases a join hos_center.ambassadors u using(uid) join hos_center.cases c on c.id=a.cid where a.uid=auth.uid() and u.enabled and not c.closed and a.cid::text=split_part(path,'/',1))
 else exists(select from hos_center.field_updates f where path=any(f.files) and (hos_center.is_staff() or exists(select from hos_center.ambassador_cases a join hos_center.ambassadors u using(uid) where a.uid=auth.uid() and u.enabled and a.cid=f.cid))) end
$$;
revoke all on function hos_center.field_access(text,boolean) from public,anon;
grant execute on function hos_center.field_access(text,boolean) to authenticated;
create policy field_upload on storage.objects for insert to authenticated with check(bucket_id='hos-field' and hos_center.field_access(name,true));
create policy field_download on storage.objects for select to authenticated using(bucket_id='hos-field' and hos_center.field_access(name,false));
create function hos_center.field_api(p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); staff boolean:=hos_center.is_staff(); k text:=p->>'action'; target bigint:=(p->>'cid')::bigint; who text; paths text[]; file_path text;
begin
 if actor is null then raise exception 'Denied' using errcode='42501'; end if;
 if k='cases' and not staff then
 return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'title',s.event_label,'country',s.country,'city',s.city,'closed',c.closed) order by c.id desc),'[]'::jsonb) from hos_center.ambassador_cases a join hos_center.ambassadors u using(uid) join hos_center.cases c on c.id=a.cid join hos_center.sources s on s.id=c.source where a.uid=actor and u.enabled and not s.archived);
 end if;
 if not staff then
 select u.display_name into who from hos_center.ambassador_cases a join hos_center.ambassadors u using(uid) where a.uid=actor and u.enabled and a.cid=target for share;
 if who is null then raise exception 'Denied' using errcode='42501'; end if;
 end if;
 if k='post' and not staff and exists(select from hos_center.cases c where c.id=target and not c.closed) then
 paths:=array(select jsonb_array_elements_text(p->'files'));
 if cardinality(paths)>10 then raise exception 'Invalid files';end if;
 foreach file_path in array paths loop
 if split_part(file_path,'/',1) is distinct from target::text or not exists(select from storage.objects o where o.bucket_id='hos-field' and o.name=file_path and o.owner_id=actor::text and hos_center.field_access(o.name,true)) then raise exception 'Invalid file';end if;
 end loop;
 insert into hos_center.field_updates(id,cid,author,author_name,body,files) values((p->>'token')::uuid,target,actor,who,trim(p->>'body'),paths);
 elsif k is distinct from 'read' then raise exception 'Denied' using errcode='42501';end if;
 return (select coalesce(jsonb_agg(to_jsonb(f) order by posted desc),'[]'::jsonb) from hos_center.field_updates f where cid=target);
end $$;
create function public.hos_field_updates(p jsonb) returns jsonb language sql security invoker set search_path='' as $$select hos_center.field_api(p)$$;
revoke all on function hos_center.field_api(jsonb),public.hos_field_updates(jsonb) from public,anon;
grant execute on function hos_center.field_api(jsonb),public.hos_field_updates(jsonb) to authenticated;