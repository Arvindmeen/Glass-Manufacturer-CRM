-- Outreach tool, phase 6: runs the send-queue edge function every minute (pg_cron + pg_net).
-- Run after the send-queue function is deployed. Re-running is safe.
-- The shared secret is generated here, kept in Supabase Vault, and checked by the function
-- through outreach_cron_secret() (service role only) — nothing to copy by hand.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'outreach_cron_secret') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'outreach_cron_secret', 'send-queue cron caller');
  end if;
end $$;

create or replace function public.outreach_cron_secret()
returns text language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'outreach_cron_secret' limit 1;
$$;
revoke all on function public.outreach_cron_secret() from public, anon, authenticated;
grant execute on function public.outreach_cron_secret() to service_role;

-- Project URL of this Supabase project (change it when the project changes).
select cron.schedule(
  'outreach-send-queue',
  '* * * * *',
  $job$
  select net.http_post(
    url := 'https://drrugmsxjigcpsmilzso.supabase.co/functions/v1/send-queue',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'outreach_cron_secret' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $job$
);
