begin;

create or replace function public.humanos_find_incident_resource_candidates(p_incident_id text)
returns setof humanos_signals_private.inbox
language plpgsql stable security definer
set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();

  return query
    select offer.*
    from humanos_signals_private.inbox need
    join humanos_signals_private.inbox offer
      on offer.kind = 'Offer'
      and offer.resource_reference is not null
      and offer.status = 'Verified'
      and lower(btrim(offer.country)) = lower(btrim(need.country))
    where need.incident_id = p_incident_id
      and need.kind = 'Need'
      and nullif(btrim(need.help_type), '') is not null
      and (
        lower(btrim(offer.help_type)) = lower(btrim(need.help_type))
        or (
          offer.help_type = 'Goods or Supplies'
          and lower(btrim(need.help_type)) = any(
            regexp_split_to_array(lower(coalesce(offer.description, '')), '[^[:alnum:]]+')
          )
        )
      )
    order by (lower(btrim(offer.city)) = lower(btrim(need.city))) desc nulls last,
      offer.submitted_at desc nulls last, offer.reference
    limit 20;
end;
$$;

revoke all on function public.humanos_find_incident_resource_candidates(text)
  from public, anon, authenticated, service_role;
grant execute on function public.humanos_find_incident_resource_candidates(text) to authenticated;

commit;
