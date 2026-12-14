-- Returns one row with one JSON value. Reads PostgreSQL catalogs only.
with requested(name) as (
  values ('intake_registry'), ('intake_contacts'), ('needs'), ('capabilities')
),
relations as (
  select c.oid, c.relname, c.relkind, c.relowner, c.relacl,
         c.relrowsecurity, c.relforcerowsecurity, n.nspname, n.oid as schema_oid
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join requested t on t.name = c.relname
  where c.relkind in ('r', 'p', 'v', 'm', 'f')
    and n.nspname not in ('pg_catalog', 'information_schema')
    and n.nspname not like 'pg_temp_%'
),
api_roles as (
  select oid, rolname, rolbypassrls
  from pg_catalog.pg_roles
  where rolname in ('anon', 'authenticated', 'service_role')
),
metadata as (
  select r.relname, r.nspname,
    jsonb_build_object(
      'schema', r.nspname,
      'relation', r.relname,
      'relation_kind', r.relkind,
      'owner', pg_catalog.pg_get_userbyid(r.relowner),
      'rls', jsonb_build_object(
        'enabled', r.relrowsecurity,
        'forced', r.relforcerowsecurity
      ),
      'columns', coalesce((
        select jsonb_agg(jsonb_build_object(
          'position', a.attnum,
          'name', a.attname,
          'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
          'not_null', a.attnotnull,
          'identity', nullif(a.attidentity::text, ''),
          'generated', nullif(a.attgenerated::text, ''),
          'default_or_generation_expression', pg_catalog.pg_get_expr(d.adbin, d.adrelid),
          'explicit_grants', coalesce((
            select jsonb_agg(jsonb_build_object(
              'grantee', case when g.grantee = 0 then 'PUBLIC'
                              else pg_catalog.pg_get_userbyid(g.grantee) end,
              'grantor', pg_catalog.pg_get_userbyid(g.grantor),
              'privilege', g.privilege_type,
              'grantable', g.is_grantable
            ) order by g.grantee, g.grantor, g.privilege_type)
            from pg_catalog.aclexplode(a.attacl) g
          ), '[]'::jsonb)
        ) order by a.attnum)
        from pg_catalog.pg_attribute a
        left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
      ), '[]'::jsonb),
      'constraints', coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', c.conname,
          'type', case c.contype
            when 'p' then 'PRIMARY KEY'
            when 'u' then 'UNIQUE'
            when 'f' then 'FOREIGN KEY'
            when 'c' then 'CHECK'
            when 'x' then 'EXCLUSION'
            when 'n' then 'NOT NULL'
            else c.contype::text end,
          'definition', pg_catalog.pg_get_constraintdef(c.oid, true),
          'validated', c.convalidated,
          'deferrable', c.condeferrable,
          'initially_deferred', c.condeferred
        ) order by c.conname)
        from pg_catalog.pg_constraint c
        where c.conrelid = r.oid
      ), '[]'::jsonb),
      'unique_indexes', coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', idx.relname,
          'primary', i.indisprimary,
          'valid', i.indisvalid,
          'definition', pg_catalog.pg_get_indexdef(i.indexrelid)
        ) order by idx.relname)
        from pg_catalog.pg_index i
        join pg_catalog.pg_class idx on idx.oid = i.indexrelid
        where i.indrelid = r.oid and i.indisunique
      ), '[]'::jsonb),
      'triggers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', t.tgname,
          'enabled', t.tgenabled,
          'function_schema', ns.nspname,
          'function_name', p.proname
        ) order by t.tgname)
        from pg_catalog.pg_trigger t
        join pg_catalog.pg_proc p on p.oid = t.tgfoid
        join pg_catalog.pg_namespace ns on ns.oid = p.pronamespace
        where t.tgrelid = r.oid and not t.tgisinternal
      ), '[]'::jsonb),
      'policies', coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', p.policyname,
          'mode', p.permissive,
          'command', p.cmd,
          'roles', p.roles,
          'using', p.qual,
          'with_check', p.with_check
        ) order by p.policyname)
        from pg_catalog.pg_policies p
        where p.schemaname = r.nspname and p.tablename = r.relname
      ), '[]'::jsonb),
      'relation_grants', coalesce((
        select jsonb_agg(jsonb_build_object(
          'grantee', case when g.grantee = 0 then 'PUBLIC'
                          else pg_catalog.pg_get_userbyid(g.grantee) end,
          'grantor', pg_catalog.pg_get_userbyid(g.grantor),
          'privilege', g.privilege_type,
          'grantable', g.is_grantable
        ) order by g.grantee, g.grantor, g.privilege_type)
        from pg_catalog.aclexplode(coalesce(r.relacl, pg_catalog.acldefault('r', r.relowner))) g
      ), '[]'::jsonb),
      'effective_api_role_privileges', coalesce((
        select jsonb_object_agg(ar.rolname, jsonb_build_object(
          'schema_usage', pg_catalog.has_schema_privilege(ar.oid, r.schema_oid, 'USAGE'),
          'bypass_rls_attribute', ar.rolbypassrls,
          'has_owner_role_privileges', pg_catalog.pg_has_role(ar.oid, r.relowner, 'USAGE'),
          'relation_privileges', coalesce((
            select jsonb_agg(p.privilege order by p.privilege)
            from (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
                         ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) p(privilege)
            where pg_catalog.has_table_privilege(ar.oid, r.oid, p.privilege)
          ), '[]'::jsonb),
          'accessible_columns', coalesce((
            select jsonb_object_agg(p.privilege, coalesce((
              select jsonb_agg(a.attname order by a.attnum)
              from pg_catalog.pg_attribute a
              where a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
                and pg_catalog.has_column_privilege(ar.oid, r.oid, a.attnum, p.privilege)
            ), '[]'::jsonb))
            from (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) p(privilege)
          ), '{}'::jsonb)
        ))
        from api_roles ar
      ), '{}'::jsonb)
    ) as details
  from relations r
)
select jsonb_object_agg(t.name, coalesce((
  select jsonb_agg(m.details order by m.nspname)
  from metadata m
  where m.relname = t.name
), '[]'::jsonb)) as signal_source_metadata
from requested t;
