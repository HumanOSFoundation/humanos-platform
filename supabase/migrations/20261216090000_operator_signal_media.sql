-- Private viewer for operator-visible needs and offers. No media is copied.
begin;
create view humanos_signals_private.signal_media as
select s.reference::text as reference, e.storage_bucket::text as bucket,
       e.storage_path::text as object_path, e.mime_type::text as mime,
       e.file_size as bytes, e.created_at
from (
  select intake_id,humanos_id,storage_bucket,storage_path,mime_type,file_size,created_at,'Need' as kind
  from public.need_evidence where status='UPLOADED' and storage_bucket='need-evidence'
  union all
  select intake_id,humanos_id,storage_bucket,storage_path,mime_type,file_size,created_at,'Offer'
  from public.capability_evidence where status='UPLOADED' and storage_bucket='capability-evidence'
) e
join public.intake_registry i on i.id=e.intake_id and i.humanos_id=e.humanos_id
join humanos_signals_private.inbox s on s.reference=i.humanos_id and s.kind=e.kind
where e.mime_type in ('image/jpeg','image/png','image/heic','video/mp4','video/quicktime')
  and e.file_size between 1 and 52428800
  and not exists (select 1 from humanos_signals_private.signal_archive a where a.intake_id=i.id);
revoke all on humanos_signals_private.signal_media from public, anon, authenticated;

create function public.humanos_signal_media(p_references text[])
returns table(reference text,bucket text,object_path text,mime text,bytes bigint)
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform humanos_signals_private.require_operator();
  if cardinality(p_references) is null or cardinality(p_references) not between 1 and 100 then
    raise exception 'Invalid reference count' using errcode='22023';
  end if;
  return query
    select m.reference,m.bucket,m.object_path,m.mime,m.bytes
    from humanos_signals_private.signal_media m
    join storage.objects o on o.bucket_id=m.bucket and o.name=m.object_path
    where m.reference=any(p_references)
    order by m.reference,m.created_at,m.object_path;
end;
$$;
revoke all on function public.humanos_signal_media(text[]) from public, anon;
grant execute on function public.humanos_signal_media(text[]) to authenticated;

create function humanos_signals_private.can_read_signal_media(p_bucket text,p_path text)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
  select exists (select 1 from humanos_signals_private.operators where user_id=auth.uid())
     and exists (select 1 from humanos_signals_private.signal_media m
                 where m.bucket=p_bucket and m.object_path=p_path);
$$;
revoke all on function humanos_signals_private.can_read_signal_media(text,text) from public, anon;
grant execute on function humanos_signals_private.can_read_signal_media(text,text) to authenticated;

create policy "Operators read linked signal media" on storage.objects
for select to authenticated using (
  bucket_id in ('need-evidence','capability-evidence')
  and humanos_signals_private.can_read_signal_media(bucket_id,name)
);
commit;
