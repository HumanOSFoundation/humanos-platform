DO $patch$
DECLARE fn regprocedure := 'hos_center.console(jsonb)'::regprocedure;
src text := pg_get_functiondef(fn);
BEGIN
IF (select md5(prosrc) from pg_proc where oid=fn) IS DISTINCT FROM '1f2bfc24e12a9c5556e1f01a53a90dfd' OR strpos(src,' or actor_id=proposal.actor or not (proposal.details @> raw)')=0 THEN RAISE EXCEPTION 'Unexpected review function version'; END IF;
EXECUTE replace(src,' or actor_id=proposal.actor or not (proposal.details @> raw)',' or not (proposal.details @> raw)');
END $patch$;