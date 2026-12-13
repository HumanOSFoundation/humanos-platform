-- Run once in the disposable staging project, after the Resources migration.
begin;

with intake as (
  insert into public.intake_registry (humanos_id, intake_type, source, status)
  values ('QA-SIGNALS-NEED-02', 'I Need Help', 'WEBSITE', 'RECEIVED')
  returning id
)
insert into public.needs (
  intake_id, need_type, title, description, country, location_text,
  urgency, people_affected, verification_status, operational_status
)
select id, 'Water', 'QA Water Request', 'Fictional request for the staging inbox.',
       'Example Country', 'Example Town', 'High', 12, 'REQUIRED', 'PENDING_VERIFICATION'
from intake;

with intake as (
  insert into public.intake_registry (humanos_id, intake_type, source, status)
  values ('HOS-C-QA-SIGNALS-02', 'I Can Help', 'WEBSITE', 'RECEIVED')
  returning id
)
insert into public.capabilities (
  intake_id, actor_type, help_type, country, state_region, city,
  additional_information, capability_status, verification_status, availability_days
)
select id, 'Individual', 'Transport', 'Example Country', 'Example Region',
       'Example City', 'Fictional offer for the staging inbox.', 'RECEIVED',
       'REQUIRED', array['Monday']
from intake;

commit;
