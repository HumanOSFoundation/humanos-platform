-- Catalog-only hints. App and Edge Function writers may not appear here.
select n.nspname as function_schema, p.proname as function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) as arguments
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname not in ('pg_catalog', 'information_schema')
  and p.prokind in ('f', 'p')
  and p.prosrc ~* '(intake_registry|intake_contacts|capabilities|\mneeds\M)'
order by function_schema, function_name, arguments;
