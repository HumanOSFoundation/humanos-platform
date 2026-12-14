-- Read-only production audit. Includes legacy HOS-C references without an Offer child.
select count(*) as offers_converted_to_incidents
from humanos_signals_private.reviews r
join public.intake_registry i on i.id = r.intake_id
left join humanos_signals_private.inbox s on s.reference = i.humanos_id
where r.status = 'Converted to Incident'
  and r.incident_id is not null
  and (s.kind = 'Offer' or i.humanos_id ~* '^HOS-C');
