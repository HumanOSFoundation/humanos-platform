-- Read-only: use the current reservation cycle, not the first one ever recorded.
create function public.humanos_assignment_balances(p_id text) returns jsonb
language plpgsql stable security definer set search_path to 'pg_catalog' as $$
begin
 perform humanos_signals_private.require_operator();
 return coalesce((
  select jsonb_object_agg(a.resource_reference,jsonb_build_object(
   'original',a.offered_quantity,'assigned',a.assigned_quantity,
   'before',case when start_event.id is not null then a.offered_quantity-coalesce(prior.used,0) end,
   'available',a.offered_quantity-coalesce(other.used,0)-a.assigned_quantity,
   'other',coalesce(other.used,0),
   'maximum',least(a.offered_quantity-coalesce(other.used,0),a.required_quantity-coalesce(same_product.used,0))
  ))
  from humanos_signals_private.incident_resource_assignments a
  join humanos_signals_private.stock_lines l on l.reference=a.resource_reference
  left join lateral (
   select e.at_time,e.id from humanos_signals_private.allocation_events e
   where e.incident_id=a.incident_id and e.resource_reference=a.resource_reference and e.action='Assigned'
   order by e.id desc limit 1
  ) start_event on true
  left join lateral (
   select sum(e.after_qty-e.before_qty) as used from humanos_signals_private.allocation_events e
   where e.resource_reference=a.resource_reference and (e.at_time,e.id)<(start_event.at_time,start_event.id)
  ) prior on true
  left join lateral (
   select sum(x.assigned_quantity) as used from humanos_signals_private.incident_resource_assignments x
   where x.resource_reference=a.resource_reference and x.incident_id<>a.incident_id
  ) other on true
  left join lateral (
   select sum(x.assigned_quantity) as used from humanos_signals_private.incident_resource_assignments x
   join humanos_signals_private.stock_lines z on z.reference=x.resource_reference
   where x.incident_id=a.incident_id and x.resource_reference<>a.resource_reference
     and x.unit=a.unit and z.product=l.product
  ) same_product on true
  where a.incident_id=p_id
 ),'{}'::jsonb);
end $$;
revoke all on function public.humanos_assignment_balances(text) from public,anon;
grant execute on function public.humanos_assignment_balances(text) to authenticated;
