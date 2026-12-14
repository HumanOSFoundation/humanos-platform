begin;

create schema humanos_signals_private;
revoke all on schema humanos_signals_private from public, anon, authenticated, service_role;

create table humanos_signals_private.operators (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table humanos_signals_private.reviews (
  intake_id bigint primary key references public.intake_registry(id),
  status text not null check (status in ('Under Review', 'Verified', 'Converted to Incident')),
  incident_id text unique,
  updated_at timestamptz not null default now(),
  check ((status = 'Converted to Incident') = (incident_id is not null))
);

alter table humanos_signals_private.operators enable row level security;
alter table humanos_signals_private.reviews enable row level security;
revoke all on all tables in schema humanos_signals_private from public, anon, authenticated, service_role;

create view humanos_signals_private.inbox as
select
  i.humanos_id as reference,
  case when k.is_offer then 'Offer' else 'Need' end as kind,
  case when k.is_offer then c.help_type else n.need_type end as help_type,
  case when k.is_offer then null::text else n.title end as title,
  case when k.is_offer then c.additional_information else n.description end as description,
  case when k.is_offer then c.city end as city,
  case when k.is_offer then c.state_region end as region,
  case when k.is_offer then c.country else n.country end as country,
  case when not k.is_offer then n.location_text end as location_text,
  case when not k.is_offer then n.urgency end as priority,
  i.source as intake_source,
  i.status as registry_status,
  case when k.is_offer then c.capability_status else n.operational_status end as intake_status,
  case when k.is_offer then c.verification_status else n.verification_status end as verification_status,
  i.created_at as submitted_at,
  coalesce(r.status, 'New') as status,
  r.incident_id,
  case when k.is_offer then jsonb_strip_nulls(jsonb_build_object(
    'Actor type', c.actor_type,
    'Offer mode', c.offer_mode,
    'Availability start', c.availability_start,
    'Availability date', c.availability_date,
    'Availability duration', c.availability_duration,
    'Availability days', c.availability_days,
    'Available from', c.availability_time_from,
    'Available until', c.availability_time_until,
    'Availability time zone', c.availability_timezone,
    'Availability notes', c.availability_notes,
    'Handoff method', c.handoff_method,
    'Delivery conditions', c.delivery_conditions,
    'Pickup instructions', c.pickup_instructions
  )) else jsonb_strip_nulls(jsonb_build_object(
    'People affected', n.people_affected::text
  )) end as registered_details
from public.intake_registry i
left join public.needs n on n.intake_id = i.id
left join public.capabilities c on c.intake_id = i.id
left join humanos_signals_private.reviews r on r.intake_id = i.id
cross join lateral (
  select c.intake_id is not null and (
    n.intake_id is null or
    lower(regexp_replace(i.intake_type, '[^a-zA-Z]', '', 'g'))
      in ('icanhelp', 'offer', 'capability')
  ) as is_offer
) k
where (n.intake_id is not null or c.intake_id is not null)
  and btrim(i.humanos_id) <> '';

revoke all on humanos_signals_private.inbox from public, anon, authenticated, service_role;

create function humanos_signals_private.require_operator()
returns void
language plpgsql stable
set search_path = pg_catalog
as $$
begin
  if not exists (
    select 1 from humanos_signals_private.operators o where o.user_id = auth.uid()
  ) then
    raise exception 'Humanitarian Signals operator access required' using errcode = '42501';
  end if;
end;
$$;

revoke all on function humanos_signals_private.require_operator()
  from public, anon, authenticated, service_role;

create function public.humanos_list_signals(p_offset integer, p_limit integer)
returns setof humanos_signals_private.inbox
language plpgsql stable security definer
set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid pagination' using errcode = '22023';
  end if;

  return query
    select s.* from humanos_signals_private.inbox s
    order by s.submitted_at desc, s.reference asc
    limit p_limit offset p_offset;
end;
$$;

create function public.humanos_advance_signal(
  p_reference text, p_expected_status text, p_next_status text
)
returns setof humanos_signals_private.inbox
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  target_intake_id bigint;
begin
  perform humanos_signals_private.require_operator();
  if (
    (p_expected_status = 'New' and p_next_status = 'Under Review')
    or (p_expected_status = 'Under Review' and p_next_status = 'Verified')
    or (p_expected_status = 'Verified' and p_next_status = 'Converted to Incident')
  ) is not true then
    raise exception 'Invalid signal transition' using errcode = '22023';
  end if;

  select i.id into strict target_intake_id
  from humanos_signals_private.inbox s
  join public.intake_registry i on i.humanos_id = s.reference
  where s.reference = p_reference;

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

create function public.humanos_get_incident_signal(p_incident_id text)
returns setof humanos_signals_private.inbox
language plpgsql stable security definer
set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();
  return query
    select s.* from humanos_signals_private.inbox s
    where s.incident_id = p_incident_id;
end;
$$;

revoke all on function public.humanos_list_signals(integer, integer),
  public.humanos_advance_signal(text, text, text),
  public.humanos_get_incident_signal(text)
  from public, anon, authenticated, service_role;

grant execute on function public.humanos_list_signals(integer, integer),
  public.humanos_advance_signal(text, text, text),
  public.humanos_get_incident_signal(text)
  to authenticated;

commit;
