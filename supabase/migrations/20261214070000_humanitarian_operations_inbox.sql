begin;

create function public.humanos_list_operations_inbox(p_offset integer, p_limit integer)
returns setof humanos_signals_private.inbox
language plpgsql stable security definer set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid pagination' using errcode = '22023';
  end if;

  return query
    select s.*
    from humanos_signals_private.inbox s
    join public.intake_registry i on i.humanos_id = s.reference
    where s.incident_id is null
      and not exists (
        select 1 from humanos_signals_private.signal_archive a where a.intake_id = i.id
      )
      and not exists (
        select 1 from humanos_signals_private.incident_resource_assignments a
        where a.resource_reference = s.resource_reference
      )
    order by (s.status in ('New', 'Under Review')) desc, s.submitted_at desc nulls last, s.reference
    limit p_limit offset p_offset;
end;
$$;

revoke all on function public.humanos_list_operations_inbox(integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.humanos_list_operations_inbox(integer, integer) to authenticated;

commit;
