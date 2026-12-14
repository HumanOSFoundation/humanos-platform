begin;

create function public.humanos_get_full_submission(p_reference text)
returns table (reference text, kind text, sections jsonb)
language plpgsql stable security definer
set search_path = pg_catalog
as $$
begin
  perform humanos_signals_private.require_operator();

  return query
    select s.reference, s.kind,
      jsonb_build_array(
        jsonb_build_object('title', 'Submission', 'fields', jsonb_build_array(
          jsonb_build_object('label', 'Form', 'value', i.intake_type),
          jsonb_build_object('label', 'Source', 'value', i.source),
          jsonb_build_object('label', 'Submitted at', 'value', i.created_at),
          jsonb_build_object('label', 'Registry status', 'value', i.status)
        )),
        jsonb_build_object('title', 'Contact', 'fields', jsonb_build_array(
          jsonb_build_object('label', 'Name', 'value', t.contact_name),
          jsonb_build_object('label', 'Email', 'value', t.contact_email),
          jsonb_build_object('label', 'Phone', 'value', t.contact_phone),
          jsonb_build_object('label', 'Organization', 'value', t.organization_name)
        ))
      ) || case s.kind
        when 'Need' then jsonb_build_array(
          jsonb_build_object('title', 'Need', 'fields', jsonb_build_array(
            jsonb_build_object('label', 'Need type', 'value', n.need_type),
            jsonb_build_object('label', 'Title', 'value', n.title),
            jsonb_build_object('label', 'Description', 'value', n.description),
            jsonb_build_object('label', 'Country', 'value', n.country),
            jsonb_build_object('label', 'Location', 'value', n.location_text),
            jsonb_build_object('label', 'Urgency', 'value', n.urgency),
            jsonb_build_object('label', 'People affected', 'value', n.people_affected::text),
            jsonb_build_object('label', 'Operational status', 'value', n.operational_status),
            jsonb_build_object('label', 'Verification status', 'value', n.verification_status)
          ))
        )
        when 'Offer' then jsonb_build_array(
          jsonb_build_object('title', 'Offer', 'fields', jsonb_build_array(
            jsonb_build_object('label', 'Actor type', 'value', c.actor_type),
            jsonb_build_object('label', 'Help type', 'value', c.help_type),
            jsonb_build_object('label', 'Offer mode', 'value', c.offer_mode),
            jsonb_build_object('label', 'Country', 'value', c.country),
            jsonb_build_object('label', 'Region', 'value', c.state_region),
            jsonb_build_object('label', 'City', 'value', c.city),
            jsonb_build_object('label', 'Additional information', 'value', c.additional_information),
            jsonb_build_object('label', 'Handoff method', 'value', c.handoff_method),
            jsonb_build_object('label', 'Delivery conditions', 'value', c.delivery_conditions),
            jsonb_build_object('label', 'Pickup instructions', 'value', c.pickup_instructions),
            jsonb_build_object('label', 'Capability status', 'value', c.capability_status),
            jsonb_build_object('label', 'Verification status', 'value', c.verification_status)
          )),
          jsonb_build_object('title', 'Availability', 'fields', jsonb_build_array(
            jsonb_build_object('label', 'Start', 'value', c.availability_start),
            jsonb_build_object('label', 'Date', 'value', c.availability_date),
            jsonb_build_object('label', 'Duration', 'value', c.availability_duration),
            jsonb_build_object('label', 'Days', 'value', c.availability_days),
            jsonb_build_object('label', 'From', 'value', c.availability_time_from),
            jsonb_build_object('label', 'Until', 'value', c.availability_time_until),
            jsonb_build_object('label', 'Time zone', 'value', c.availability_timezone),
            jsonb_build_object('label', 'Notes', 'value', c.availability_notes)
          ))
        )
      end
    from humanos_signals_private.inbox s
    join public.intake_registry i on i.humanos_id = s.reference
    left join public.intake_contacts t on t.intake_id = i.id
    left join public.needs n on n.intake_id = i.id and s.kind = 'Need'
    left join public.capabilities c on c.intake_id = i.id and s.kind = 'Offer'
    where s.reference = p_reference;
end;
$$;

revoke all on function public.humanos_get_full_submission(text)
  from public, anon, authenticated, service_role;
grant execute on function public.humanos_get_full_submission(text) to authenticated;

notify pgrst, 'reload schema';
commit;
