-- Outreach tool, phase 1: clients (workspaces), members, sending domains, secrets.
-- Every outreach table carries client_id and is protected by row level security:
-- a signed-in user sees only the clients they are a member of.

create extension if not exists pgcrypto;

-- ---------- clients ----------
create table public.clients (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(trim(name)) > 0),
  slug            text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  -- Legal sender details for the email footer (required by law in CH/EU).
  company_name    text not null default '',
  company_address text not null default '',
  website         text not null default '',
  timezone        text not null default 'Europe/Zurich',
  -- Sending window, e.g. Mon–Fri 08:00–17:00 (ISO weekday 1 = Monday).
  send_days       smallint[] not null default '{1,2,3,4,5}',
  send_start      time not null default '08:00',
  send_end        time not null default '17:00',
  -- Random spacing between two sends, in seconds.
  spacing_min_sec integer not null default 60  check (spacing_min_sec >= 0),
  spacing_max_sec integer not null default 240 check (spacing_max_sec >= spacing_min_sec),
  -- Optional cap per recipient domain per day (null = no cap).
  max_per_recipient_domain_per_day integer check (max_per_recipient_domain_per_day > 0),
  -- Auto-pause thresholds (fraction, 0.05 = 5 %).
  bounce_pause_rate    numeric(5,4) not null default 0.05  check (bounce_pause_rate between 0 and 1),
  complaint_pause_rate numeric(5,4) not null default 0.003 check (complaint_pause_rate between 0 and 1),
  -- Allow the same address to be emailed again in a later campaign of this client.
  allow_repeat_contact boolean not null default false,
  archived        boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ---------- members ----------
create table public.client_members (
  client_id  uuid not null references public.clients(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null default 'editor' check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (client_id, user_id)
);

create or replace function public.is_client_member(cid uuid, min_role text default 'viewer')
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.client_members m
    where m.client_id = cid
      and m.user_id = auth.uid()
      and case min_role
            when 'viewer' then true
            when 'editor' then m.role in ('owner', 'editor')
            when 'owner'  then m.role = 'owner'
            else false
          end
  );
$$;

-- The creator of a client becomes its owner.
create or replace function public.add_client_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    insert into public.client_members (client_id, user_id, role) values (new.id, auth.uid(), 'owner')
    on conflict do nothing;
  end if;
  return new;
end $$;

create trigger clients_add_owner after insert on public.clients
  for each row execute function public.add_client_owner();

-- ---------- sending domains ----------
create table public.sending_domains (
  id             uuid primary key default gen_random_uuid(),
  client_id      uuid not null references public.clients(id) on delete cascade,
  -- Sending subdomain verified in Resend, e.g. mail.clientdomain.ch (never the main domain).
  domain         text not null check (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  from_name      text not null default '',
  from_email     text not null,
  reply_to       text not null default '',
  daily_limit    integer not null default 30 check (daily_limit between 1 and 10000),
  -- Status reported by the provider (phase 5): pending | verified | failed.
  provider_status text not null default 'pending' check (provider_status in ('pending', 'verified', 'failed')),
  provider_domain_id text,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (client_id, domain),
  -- The from address must belong to the sending domain.
  check (lower(split_part(from_email, '@', 2)) = domain)
);
create index sending_domains_client_idx on public.sending_domains(client_id);

-- ---------- secrets (provider API keys) ----------
-- Never readable from the browser: no policies are granted to authenticated users,
-- only edge functions (service role) read it. The UI writes through the set_client_secret RPC.
create table public.client_secrets (
  client_id     uuid not null references public.clients(id) on delete cascade,
  provider      text not null default 'resend',
  api_key       text not null,
  key_hint      text not null default '',   -- last 4 characters, shown in the UI
  updated_at    timestamptz not null default now(),
  primary key (client_id, provider)
);

create or replace function public.set_client_secret(cid uuid, prov text, key text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_client_member(cid, 'owner') then
    raise exception 'not allowed';
  end if;
  insert into public.client_secrets (client_id, provider, api_key, key_hint, updated_at)
  values (cid, prov, key, right(key, 4), now())
  on conflict (client_id, provider) do update
    set api_key = excluded.api_key, key_hint = excluded.key_hint, updated_at = now();
end $$;

-- Safe view for the UI: whether a key is set and its last 4 characters.
create or replace function public.client_secret_status(cid uuid)
returns table (provider text, key_hint text, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.provider, s.key_hint, s.updated_at from public.client_secrets s
  where s.client_id = cid and public.is_client_member(cid);
$$;

-- ---------- updated_at ----------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create trigger clients_touch before update on public.clients
  for each row execute function public.touch_updated_at();
create trigger sending_domains_touch before update on public.sending_domains
  for each row execute function public.touch_updated_at();

-- ---------- row level security ----------
alter table public.clients         enable row level security;
alter table public.client_members  enable row level security;
alter table public.sending_domains enable row level security;
alter table public.client_secrets  enable row level security;

create policy clients_select on public.clients for select using (public.is_client_member(id));
create policy clients_insert on public.clients for insert with check (auth.uid() is not null);
create policy clients_update on public.clients for update using (public.is_client_member(id, 'editor'));
create policy clients_delete on public.clients for delete using (public.is_client_member(id, 'owner'));

create policy members_select on public.client_members for select using (public.is_client_member(client_id));
create policy members_write  on public.client_members for all
  using (public.is_client_member(client_id, 'owner'))
  with check (public.is_client_member(client_id, 'owner'));

create policy domains_select on public.sending_domains for select using (public.is_client_member(client_id));
create policy domains_write  on public.sending_domains for all
  using (public.is_client_member(client_id, 'editor'))
  with check (public.is_client_member(client_id, 'editor'));

-- client_secrets: intentionally no policies (service role only).

revoke all on function public.set_client_secret(uuid, text, text) from public, anon;
grant execute on function public.set_client_secret(uuid, text, text) to authenticated;
grant execute on function public.client_secret_status(uuid) to authenticated;
