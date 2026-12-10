-- Every API key is kept encrypted in Supabase Vault, on the server only:
--   * each client's provider secrets (Resend API key, Resend webhook signing secret);
--   * each user's own OpenAI key (new table ai_keys).
-- Tables hold only a reference to the Vault entry and a 4-character hint for the UI. Vault encrypts
-- with a key Supabase keeps outside the database, so a copy of the tables or a backup reveals nothing.
-- Plain values can be read only by the service role (edge functions), never through the API.
-- Re-running is safe.

/* ---------------- client secrets → Vault ---------------- */

alter table public.client_secrets add column if not exists secret_id uuid;

-- Move any plain-text value into Vault.
do $$
declare r record;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'client_secrets' and column_name = 'api_key') then
    for r in execute 'select client_id, provider, api_key from public.client_secrets where secret_id is null and api_key <> ''''' loop
      update public.client_secrets
        set secret_id = vault.create_secret(r.api_key, null, 'outreach ' || r.provider || ' secret')
        where client_id = r.client_id and provider = r.provider;
    end loop;
  end if;
end $$;

delete from public.client_secrets where secret_id is null; -- empty rows (none expected)
alter table public.client_secrets drop constraint if exists client_secrets_key_not_empty;
alter table public.client_secrets drop column if exists api_key;
alter table public.client_secrets alter column secret_id set not null;

-- Deleting a row (or its client) destroys the Vault entry too.
create or replace function public.drop_vault_secret()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end $$;
revoke all on function public.drop_vault_secret() from public, anon, authenticated;

drop trigger if exists client_secrets_drop_vault on public.client_secrets;
create trigger client_secrets_drop_vault after delete on public.client_secrets
  for each row execute function public.drop_vault_secret();

-- Same signature as before (the app is unchanged); the value goes to Vault.
create or replace function public.set_client_secret(cid uuid, prov text, key text)
returns void language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if not public.is_client_member(cid, 'owner') then
    raise exception 'not allowed';
  end if;
  if coalesce(length(key), 0) = 0 then
    raise exception 'empty secret';
  end if;
  select secret_id into sid from public.client_secrets where client_id = cid and provider = prov;
  if sid is null then
    insert into public.client_secrets (client_id, provider, secret_id, key_hint, updated_at)
    values (cid, prov, vault.create_secret(key, null, 'outreach ' || prov || ' secret'), right(key, 4), now());
  else
    perform vault.update_secret(sid, key);
    update public.client_secrets set key_hint = right(key, 4), updated_at = now() where client_id = cid and provider = prov;
  end if;
end $$;
revoke all on function public.set_client_secret(uuid, text, text) from public, anon;
grant execute on function public.set_client_secret(uuid, text, text) to authenticated;

-- Plain value for the edge functions (service role only).
create or replace function public.client_secret_value(cid uuid, prov text)
returns text language sql stable security definer set search_path = public as $$
  select d.decrypted_secret
  from public.client_secrets s join vault.decrypted_secrets d on d.id = s.secret_id
  where s.client_id = cid and s.provider = prov;
$$;
revoke all on function public.client_secret_value(uuid, text) from public, anon, authenticated;
grant execute on function public.client_secret_value(uuid, text) to service_role;

/* ---------------- each user's own OpenAI key ---------------- */

-- mode 'device':  kept until the user removes it.
-- mode 'session': "until I close the browser". The value in Vault is additionally encrypted
--                 with a random code that only that browser tab holds (sessionStorage), so it
--                 becomes unusable when the browser closes; the row expires 24 h after last use.
create table if not exists public.ai_keys (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  mode       text not null check (mode in ('device', 'session')),
  secret_id  uuid not null,
  key_hint   text not null default '',
  expires_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.ai_keys enable row level security;
-- ai_keys: intentionally no policies (service role only, through the functions below).

drop trigger if exists ai_keys_drop_vault on public.ai_keys;
create trigger ai_keys_drop_vault after delete on public.ai_keys
  for each row execute function public.drop_vault_secret();

create or replace function public.ai_key_put(uid uuid, val text, key_mode text, hint text, expires timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  select secret_id into sid from public.ai_keys where user_id = uid;
  if sid is null then
    insert into public.ai_keys (user_id, mode, secret_id, key_hint, expires_at, updated_at)
    values (uid, key_mode, vault.create_secret(val, null, 'openai key of a user'), hint, expires, now());
  else
    perform vault.update_secret(sid, val);
    update public.ai_keys set mode = key_mode, key_hint = hint, expires_at = expires, updated_at = now() where user_id = uid;
  end if;
end $$;

-- The stored value; an expired one is deleted instead. `touch` extends a session key by 24 h.
create or replace function public.ai_key_get(uid uuid, touch boolean default false)
returns table (mode text, val text, key_hint text)
language plpgsql security definer set search_path = public as $$
begin
  delete from public.ai_keys k where k.user_id = uid and k.expires_at is not null and k.expires_at < now();
  if touch then
    update public.ai_keys k set expires_at = now() + interval '24 hours' where k.user_id = uid and k.mode = 'session';
  end if;
  return query
    select k.mode, d.decrypted_secret, k.key_hint
    from public.ai_keys k join vault.decrypted_secrets d on d.id = k.secret_id
    where k.user_id = uid;
end $$;

create or replace function public.ai_key_delete(uid uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.ai_keys where user_id = uid;
$$;

revoke all on function public.ai_key_put(uuid, text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.ai_key_get(uuid, boolean) from public, anon, authenticated;
revoke all on function public.ai_key_delete(uuid) from public, anon, authenticated;
grant execute on function public.ai_key_put(uuid, text, text, text, timestamptz) to service_role;
grant execute on function public.ai_key_get(uuid, boolean) to service_role;
grant execute on function public.ai_key_delete(uuid) to service_role;

-- Expired "until I close the browser" keys are removed every hour.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'ai-keys-expire') then
    perform cron.unschedule('ai-keys-expire');
  end if;
  perform cron.schedule('ai-keys-expire', '17 * * * *', $job$delete from public.ai_keys where expires_at < now()$job$);
end $$;
