-- Read-only inventory of candidate catalog relations and their columns.
select n.nspname as schema_name, c.relname as relation_name, c.relkind,
       string_agg(a.attname || ' ' || pg_catalog.format_type(a.atttypid, a.atttypmod),
                  ', ' order by a.attnum) as columns
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
where c.relkind in ('r', 'p', 'v', 'm', 'f')
  and n.nspname not in ('pg_catalog', 'information_schema')
  and c.relname ~* '(resource|recurso|inventory|inventario|capabilit)'
group by n.nspname, c.relname, c.relkind
order by n.nspname, c.relname;
