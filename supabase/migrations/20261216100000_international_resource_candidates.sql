-- Only offer suggestions change. Keep the operator check, return type and assignment workflow.
create or replace function public.humanos_find_incident_resource_candidates(p_incident_id text)
returns setof humanos_signals_private.inbox
language plpgsql stable security definer set search_path to 'pg_catalog'
as $fn$
declare
  candidate record;
  result humanos_signals_private.inbox;
begin
  perform humanos_signals_private.require_operator();

  for candidate in
    with archived as (
      select i.humanos_id as reference from public.intake_registry i
      join humanos_signals_private.signal_archive a on a.intake_id=i.id
    ), request as (
      select n.*,
        ' ' || regexp_replace(regexp_replace(lower(concat_ws(' ',n.title,n.description)),
          '\mibuprofeno\M','ibuprofen','g'), '[^[:alnum:]]+', ' ', 'g') || ' ' as words
      from humanos_signals_private.inbox n
      where n.incident_id = p_incident_id and n.kind = 'Need' and n.status = 'Converted to Incident'
        and not exists (select 1 from archived x where x.reference=n.reference)
    ), eligible as (
      select o as offer, o.reference, o.submitted_at,
        coalesce(nullif(lower(trim(o.country)),'') = nullif(lower(trim(n.country)),''),false) as domestic,
        nullif(trim(o.country),'') is not null and nullif(trim(n.country),'') is not null as known_country,
        lower(trim(o.city)) = lower(trim(n.city)) as nearby,
        nullif(lower(trim(n.help_type)),'') = lower(trim(o.help_type)) or
          (o.help_type='Goods or Supplies' and nullif(lower(trim(n.help_type)),'') = any(
            regexp_split_to_array(lower(coalesce(o.description,'')), '[^[:alnum:]]+'))) as category_match,
        item.products, alloc.balance
      from request n
      join humanos_signals_private.inbox o on o.kind='Offer' and o.status='Verified'
      join humanos_signals_private.resources r on r.reference=o.resource_reference
      left join lateral (
        select string_agg(concat_ws(' ',trim(i.item_description),i.quantity,
                 coalesce(nullif(i.quantity_unit_other,''),i.quantity_unit)), '; ' order by i.item_order) as products
        from public.capability_items i
        cross join lateral (
          select trim(regexp_replace(regexp_replace(lower(i.item_description),
            '\mibuprofeno\M','ibuprofen','g'),'[^[:alnum:]]+',' ','g')) as term
        ) k
        where i.capability_id=r.capability_id and length(k.term)>=3
          and k.term ~ '[[:alpha:]]'
          and k.term not in ('other','otro','goods','supplies','medical','medical supplies','items','varios','ayuda','help')
          and strpos(n.words,' ' || k.term || ' ')>0
      ) item on true
      left join lateral (
        select min(a.offered_quantity)-sum(a.assigned_quantity) as balance
        from humanos_signals_private.incident_resource_assignments a
        where a.resource_reference=r.reference
      ) alloc on true
      where not exists (select 1 from archived x where x.reference=o.reference)
    )
    select * from eligible
    where (products is not null or (domestic and category_match))
      and (balance is null or balance>0)
    order by (products is not null) desc, domestic desc, nearby desc nulls last,
      submitted_at desc nulls last, reference
    limit 20
  loop
    result := candidate.offer;
    result.registered_details := coalesce(result.registered_details,'{}'::jsonb) ||
      jsonb_strip_nulls(jsonb_build_object(
        'Match',coalesce(candidate.products,'Category only'),
        'Route',case when candidate.domestic then 'Same country' when candidate.known_country then 'International' else 'Confirm country' end,
        'Before assignment','Confirm the product, available quantity, common unit and delivery arrangements.'
      ));
    return next result;
  end loop;
end
$fn$;
revoke execute on function public.humanos_find_incident_resource_candidates(text) from public, anon;
grant execute on function public.humanos_find_incident_resource_candidates(text) to authenticated;
