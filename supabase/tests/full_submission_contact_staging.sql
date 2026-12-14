insert into public.intake_contacts (
  intake_id,
  contact_name,
  contact_email,
  contact_phone
)
select
  i.id,
  'QA Contact',
  'qa-contact@example.com',
  '+1 202-555-0100'
from public.intake_registry i
join public.capabilities c on c.intake_id = i.id
where i.humanos_id = 'HOS-C-QA-SIGNALS-02'
on conflict (intake_id) do update
set contact_email = excluded.contact_email,
    contact_phone = excluded.contact_phone
returning id, intake_id, contact_email, contact_phone;
