begin;

create table humanos_signals_private.signal_archive (
  intake_id bigint primary key references public.intake_registry(id),
  archived_by uuid not null,
  archived_at timestamptz not null default now()
);
alter table humanos_signals_private.signal_archive enable row level security;
revoke all on humanos_signals_private.signal_archive from public, anon, authenticated, service_role;

create function public.humanos_archive_unverified_signal(p_reference text)
returns void
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  target_intake_id bigint;
begin
  perform humanos_signals_private.require_operator();
  select i.id into strict target_intake_id
    from public.intake_registry i where i.humanos_id = p_reference for update;
  if not exists (
    select 1 from humanos_signals_private.inbox s
    where s.reference = p_reference and s.status in ('New', 'Under Review')
      and s.resource_reference is null and s.incident_id is null
  ) then
    raise exception 'Only unverified signals can be archived' using errcode = '40001';
  end if;

  insert into humanos_signals_private.signal_archive (intake_id, archived_by)
    values (target_intake_id, auth.uid()) on conflict (intake_id) do nothing;
end;
$$;

revoke all on function public.humanos_archive_unverified_signal(text)
  from public, anon, authenticated, service_role;
grant execute on function public.humanos_archive_unverified_signal(text) to authenticated;

create or replace function public.humanos_list_signals(p_offset integer, p_limit integer)
returns setof humanos_signals_private.inbox
language plpgsql stable security definer set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid pagination' using errcode = '22023';
  end if;
  return query
    select s.* from humanos_signals_private.inbox s
    join public.intake_registry i on i.humanos_id = s.reference
    where not exists (
      select 1 from humanos_signals_private.signal_archive a where a.intake_id = i.id
    )
    order by s.submitted_at desc, s.reference asc
    limit p_limit offset p_offset;
end;
$$;

create or replace function public.humanos_advance_signal(
  p_reference text, p_expected_status text, p_next_status text
)
returns setof humanos_signals_private.inbox
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  target_intake_id bigint;
  target_kind text;
begin
  perform humanos_signals_private.require_operator();
  if (
    (p_expected_status = 'New' and p_next_status = 'Under Review')
    or (p_expected_status = 'Under Review' and p_next_status = 'Verified')
    or (p_expected_status = 'Verified' and p_next_status = 'Converted to Incident')
  ) is not true then
    raise exception 'Invalid signal transition' using errcode = '22023';
  end if;

  select i.id, s.kind into strict target_intake_id, target_kind
  from humanos_signals_private.inbox s
  join public.intake_registry i on i.humanos_id = s.reference
  where s.reference = p_reference for update of i;

  if exists (select 1 from humanos_signals_private.signal_archive a where a.intake_id = target_intake_id) then
    raise exception 'Signal has been archived' using errcode = '40001';
  end if;

  if p_next_status = 'Converted to Incident' and (
    target_kind <> 'Need' or p_reference ~* '^HOS-C'
  ) then
    raise exception 'Only Need signals can be converted to incidents' using errcode = '22023';
  end if;

  if p_expected_status = 'New' then
    insert into humanos_signals_private.reviews (intake_id, status)
    values (target_intake_id, p_next_status)
    on conflict (intake_id) do nothing;
  else
    update humanos_signals_private.reviews r
    set status = p_next_status,
        incident_id = case when p_next_status = 'Converted to Incident'
                          then 'INC-' || gen_random_uuid()::text end,
        updated_at = now()
    where r.intake_id = target_intake_id and r.status = p_expected_status;
  end if;

  return query
    select s.* from humanos_signals_private.inbox s
    where s.reference = p_reference and s.status = p_next_status;
  if not found then
    raise exception 'Signal status changed; refresh before retrying' using errcode = '40001';
  end if;
end;
$$;

commit;
