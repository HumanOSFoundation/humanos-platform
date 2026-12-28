-- Provision config once with enabled=false, start_id=0 and the worker's URL in endpoint.
-- Example: insert into hos_case_mail.config(start_id,endpoint) values(0,'https://PROJECTREF.supabase.co/functions/v1/hos-case-mail');
-- Deploy hos-case-mail with gateway JWT verification off. Its single-use wake nonce
-- is verified inside the service-only claim RPC; requests cannot choose recipients.
-- Set the private config endpoint to this project's /functions/v1/hos-case-mail before activation.
-- Take the starting event id only once, so re-running this migration cannot skip notifications.
do $$begin
 if not exists(select from hos_case_mail.config) then raise exception 'Mail endpoint required';end if;
end $$;
lock table hos_center.audit in share mode;
update hos_case_mail.config set start_id=(select coalesce(max(id),0) from hos_center.audit),enabled=true where not enabled;
select cron.schedule('hos-request-case-notices-v1','* * * * *','select hos_case_mail.tick()');