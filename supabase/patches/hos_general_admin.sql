create table hos_center.general_admins(uid uuid primary key references humanos_signals_private.operators(user_id) on delete cascade);
create table hos_center.access_history(id bigint generated always as identity primary key,recorded timestamptz not null default clock_timestamp(),actor uuid not null, affected uuid not null,operation text not null,cid bigint,reason text not null);
alter table hos_center.general_admins enable row level security;
alter table hos_center.access_history enable row level security;
revoke all on hos_center.general_admins,hos_center.access_history from public,anon,authenticated;
alter table hos_center.field_updates drop constraint field_updates_author_fkey,add column by_admin boolean not null default false;
create function hos_center.is_general_admin() returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is not null and exists(select from hos_center.general_admins where uid=auth.uid())$$;
revoke all on function hos_center.is_general_admin() from public,anon,authenticated;
create or replace function hos_center.field_access(path text,writing boolean) returns boolean language sql security definer stable set search_path='' as $$
 select auth.uid() is not null and case when writing then
 (not hos_center.is_staff() or hos_center.is_general_admin()) and path ~ '^[0-9]+/[a-f0-9-]{36}/[a-f0-9-]{36}[.](jpg|png|webp|heic|mp4|mov|webm)$' and split_part(path,'/',2)=auth.uid()::text and exists(select from hos_center.cases c where not c.closed and c.id::text=split_part(path,'/',1) and (hos_center.is_general_admin() or exists(select from hos_center.ambassador_cases a join hos_center.ambassadors u using(uid) where a.uid=auth.uid() and u.enabled and a.cid=c.id)))
 else exists(select from hos_center.field_updates f where path=any(f.files) and (hos_center.is_staff() or exists(select from hos_center.ambassador_cases a join hos_center.ambassadors u using(uid) where a.uid=auth.uid() and u.enabled and a.cid=f.cid))) end
$$;
create or replace function hos_center.field_api(p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare admin_access boolean:=hos_center.is_general_admin(); member uuid; display text; actor uuid:=auth.uid(); staff boolean:=hos_center.is_staff(); k text:=p->>'action'; target bigint:=(p->>'cid')::bigint; who text; paths text[]; file_path text;
begin
 if actor is null then raise exception 'Denied' using errcode='42501'; end if;
 if k='access' then return jsonb_build_array(jsonb_build_object('general',admin_access));end if;
 if k in ('users','operator','ambassador','assign','remove','disable') then
 if not admin_access then raise exception 'Denied' using errcode='42501';end if;
 if k<>'users' then
 select id into strict member from auth.users where id=(p->>'uid')::uuid and email_confirmed_at is not null and deleted_at is null for update;
 if member=actor or exists(select from hos_center.general_admins where uid=member) or nullif(trim(p->>'reason'),'') is null or length(p->>'reason')>500 then raise exception 'Denied' using errcode='42501';end if;
 if k in ('operator','ambassador') and (exists(select from humanos_signals_private.operators where user_id=member) or exists(select from hos_center.ambassadors where uid=member and enabled)) then raise exception 'Disable prior role';end if;
 if k='operator' then insert into humanos_signals_private.operators(user_id) values(member);
 elsif k='ambassador' then
 display:=trim(p->>'name');if length(display)>80 then raise exception 'Name';end if;
 insert into hos_center.ambassadors(uid,display_name) values(member,display) on conflict(uid) do update set enabled=true,display_name=excluded.display_name;
 elsif k='disable' then
 delete from hos_center.ambassador_cases where uid=member;
 update hos_center.ambassadors set enabled=false where uid=member;
 delete from humanos_signals_private.operators where user_id=member;
 elsif k='assign' then
 if not exists(select from hos_center.cases where id=target and not closed) or not exists(select from hos_center.ambassadors where uid=member and enabled) then raise exception 'Invalid assignment';end if;
 insert into hos_center.ambassador_cases(uid,cid) values(member,target);
 elsif k='remove' then delete from hos_center.ambassador_cases where uid=member and cid=target;
 if not found then raise exception 'Missing';end if;
 end if;
 insert into hos_center.access_history(actor,affected,operation,cid,reason) values(actor,member,k,target,trim(p->>'reason'));
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('uid',u.id,'email',u.email,'role',case when g.uid is not null then 'admin' when o.user_id is not null then 'operator' when a.enabled then 'ambassador' else 'none' end,'assigned',array(select cid from hos_center.ambassador_cases where uid=u.id)) order by u.email),'[]'::jsonb) from auth.users u left join hos_center.general_admins g on g.uid=u.id left join humanos_signals_private.operators o on o.user_id=u.id left join hos_center.ambassadors a on a.uid=u.id where u.email_confirmed_at is not null and u.deleted_at is null and u.email is not null);
 end if;
 if k='cases' and not staff then
 return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'title',coalesce(s.event_label,s.event_code),'country',s.country,'city',s.city,'closed',c.closed) order by c.id desc),'[]'::jsonb) from hos_center.ambassador_cases a join hos_center.ambassadors u using(uid) join hos_center.cases c on c.id=a.cid join hos_center.sources s on s.id=c.source where a.uid=actor and u.enabled and not s.archived);
 end if;
 if not staff then
 select u.display_name into who from hos_center.ambassador_cases a join hos_center.ambassadors u using(uid) where a.uid=actor and u.enabled and a.cid=target for share;
 if who is null then raise exception 'Denied' using errcode='42501'; end if;
 end if;
 if admin_access then who:='HumanOS';end if;
 if k='post' and (admin_access or not staff) and exists(select from hos_center.cases c where c.id=target and not c.closed) then
 paths:=array(select jsonb_array_elements_text(p->'files'));
 if cardinality(paths)>10 then raise exception 'Invalid files';end if;
 foreach file_path in array paths loop
 if split_part(file_path,'/',1) is distinct from target::text or not exists(select from storage.objects o where o.bucket_id='hos-field' and o.name=file_path and o.owner_id=actor::text and hos_center.field_access(o.name,true)) then raise exception 'Invalid file';end if;
 end loop;
 insert into hos_center.field_updates(id,cid,author,author_name,body,files,by_admin) values((p->>'token')::uuid,target,actor,who,trim(p->>'body'),paths,admin_access);
 elsif k is distinct from 'read' then raise exception 'Denied' using errcode='42501';end if;
 return (select coalesce(jsonb_agg(to_jsonb(f) order by posted desc),'[]'::jsonb) from hos_center.field_updates f where cid=target);
end $$;
