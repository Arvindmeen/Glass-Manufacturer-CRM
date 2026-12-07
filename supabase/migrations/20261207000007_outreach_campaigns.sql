-- Outreach tool, phase 6: campaigns, recipients (the queue) and the functions the sender uses.
-- The send-queue edge function (service role) sends; the app creates drafts and changes status
-- only through start_campaign / set_campaign_status.

-- ---------- campaigns ----------
create table public.campaigns (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.clients(id) on delete cascade,
  name          text not null check (length(trim(name)) > 0),
  status        text not null default 'draft' check (status in ('draft', 'running', 'paused', 'completed', 'cancelled')),
  template_ids  uuid[] not null default '{}',   -- variants, rotated over recipients
  domain_ids    uuid[] not null default '{}',
  lead_filter   jsonb not null default '{}'::jsonb check (jsonb_typeof(lead_filter) = 'object'),
  dry_run       boolean not null default false,  -- full queue run without handing emails to the provider
  pause_reason  text not null default '',
  started_at    timestamptz,
  completed_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index campaigns_client_idx on public.campaigns (client_id);
create index campaigns_running_idx on public.campaigns (status) where status = 'running';
create trigger campaigns_touch before update on public.campaigns
  for each row execute function public.touch_updated_at();

-- ---------- recipients: one row per lead and campaign, variant fixed at start ----------
create table public.campaign_recipients (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null references public.campaigns(id) on delete cascade,
  client_id    uuid not null references public.clients(id) on delete cascade,
  lead_id      uuid references public.leads(id) on delete set null,
  email        text not null check (email = lower(email)),
  template_id  uuid references public.templates(id) on delete set null,
  position     integer not null default 0,
  status       text not null default 'queued'
                 check (status in ('queued', 'sending', 'sent', 'simulated', 'skipped', 'failed', 'cancelled')),
  skip_reason  text not null default '',
  domain_id    uuid references public.sending_domains(id) on delete set null,
  message_id   uuid references public.messages(id) on delete set null,
  attempts     integer not null default 0,
  last_error   text not null default '',
  not_before   timestamptz,          -- retry later (temporary provider errors)
  claimed_at   timestamptz,          -- set while a sender works on it
  sent_at      timestamptz,
  created_at   timestamptz not null default now()
);
create unique index recipients_campaign_email_uq on public.campaign_recipients (campaign_id, email) where email <> '';
create index recipients_queue_idx on public.campaign_recipients (campaign_id, status, position);
create index recipients_client_idx on public.campaign_recipients (client_id);

-- ---------- sender bookkeeping ----------
alter table public.sending_domains add column if not exists next_send_at timestamptz;  -- random spacing per domain

alter table public.messages add column if not exists campaign_id uuid references public.campaigns(id) on delete set null;
alter table public.messages add column if not exists recipient_id uuid references public.campaign_recipients(id) on delete set null;
alter table public.messages add column if not exists to_domain text generated always as (lower(split_part(to_email, '@', 2))) stored;
alter table public.messages drop constraint if exists messages_status_check;
alter table public.messages add constraint messages_status_check
  check (status in ('queued', 'sent', 'failed', 'delivered', 'bounced', 'complained', 'simulated'));
create index if not exists messages_domain_day_idx on public.messages (domain_id, created_at) where kind = 'campaign';
create index if not exists messages_to_domain_idx on public.messages (client_id, to_domain, created_at) where kind = 'campaign';
create index if not exists messages_contacted_idx on public.messages (client_id, lower(to_email)) where kind = 'campaign';

-- ---------- row level security ----------
alter table public.campaigns enable row level security;
alter table public.campaign_recipients enable row level security;

create policy campaigns_select on public.campaigns for select using (public.is_client_member(client_id));
create policy campaigns_insert on public.campaigns for insert
  with check (public.is_client_member(client_id, 'editor') and status = 'draft');
-- Only drafts are edited directly; everything after start goes through the functions below.
create policy campaigns_update on public.campaigns for update
  using (public.is_client_member(client_id, 'editor') and status = 'draft')
  with check (public.is_client_member(client_id, 'editor') and status = 'draft');
create policy campaigns_delete on public.campaigns for delete
  using (public.is_client_member(client_id, 'editor') and status in ('draft', 'completed', 'cancelled'));

create policy recipients_select on public.campaign_recipients for select using (public.is_client_member(client_id));
create policy recipients_insert on public.campaign_recipients for insert
  with check (
    public.is_client_member(client_id, 'editor')
    and exists (select 1 from public.campaigns c where c.id = campaign_id and c.client_id = campaign_recipients.client_id and c.status = 'draft')
  );
create policy recipients_delete on public.campaign_recipients for delete
  using (
    public.is_client_member(client_id, 'editor')
    and exists (select 1 from public.campaigns c where c.id = campaign_id and c.status = 'draft')
  );

-- ---------- status changes from the app ----------
create or replace function public.start_campaign(cid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c public.campaigns;
begin
  select * into c from public.campaigns where id = cid for update;
  if c.id is null or not public.is_client_member(c.client_id, 'editor') then raise exception 'not allowed'; end if;
  if c.status <> 'draft' then raise exception 'campaign is not a draft'; end if;
  if not exists (select 1 from public.campaign_recipients where campaign_id = cid and status = 'queued') then
    raise exception 'no recipients to send to';
  end if;
  update public.campaigns set status = 'running', started_at = now(), pause_reason = '' where id = cid;
end $$;

create or replace function public.set_campaign_status(cid uuid, new_status text)
returns void language plpgsql security definer set search_path = public as $$
declare c public.campaigns;
begin
  select * into c from public.campaigns where id = cid for update;
  if c.id is null or not public.is_client_member(c.client_id, 'editor') then raise exception 'not allowed'; end if;
  if new_status = 'paused' and c.status = 'running' then
    update public.campaigns set status = 'paused', pause_reason = '' where id = cid;
  elsif new_status = 'running' and c.status = 'paused' then
    update public.campaigns set status = 'running', pause_reason = '' where id = cid;
  elsif new_status = 'cancelled' and c.status in ('running', 'paused') then
    update public.campaigns set status = 'cancelled', completed_at = now() where id = cid;
    update public.campaign_recipients set status = 'cancelled' where campaign_id = cid and status = 'queued';
  else
    raise exception 'cannot change % to %', c.status, new_status;
  end if;
end $$;

-- ---------- sender (service role only) ----------

-- Takes the next queued recipient of a campaign (safe with parallel runs), honouring the optional
-- cap per recipient domain per day.
create or replace function public.claim_recipient(p_campaign uuid, p_day_start timestamptz, p_cap integer)
returns setof public.campaign_recipients language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.campaign_recipients r
     set status = 'sending', attempts = r.attempts + 1, claimed_at = now()
   where r.id = (
     select q.id from public.campaign_recipients q
      where q.campaign_id = p_campaign and q.status = 'queued'
        and (q.not_before is null or q.not_before <= now())
        and (p_cap is null or (
              select count(*) from public.messages m
               where m.client_id = q.client_id and m.kind = 'campaign'
                 and m.to_domain = split_part(q.email, '@', 2)
                 and m.created_at >= p_day_start and m.status <> 'failed'
            ) < p_cap)
      order by q.position
      limit 1
      for update skip locked)
  returning r.*;
end $$;

-- Reserves the next send slot of a domain (random spacing); false when the slot is not free yet.
create or replace function public.claim_domain_slot(p_domain uuid, p_next timestamptz)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.sending_domains set next_send_at = p_next
   where id = p_domain and (next_send_at is null or next_send_at <= now());
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- Recipients left in "sending" by a crashed run go back to the queue (their message id is kept,
-- so the provider idempotency key prevents a double send).
create or replace function public.release_stale_recipients()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.campaign_recipients set status = 'queued'
   where status = 'sending' and claimed_at < now() - interval '10 minutes';
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.start_campaign(uuid) from public, anon;
revoke all on function public.set_campaign_status(uuid, text) from public, anon;
grant execute on function public.start_campaign(uuid) to authenticated;
grant execute on function public.set_campaign_status(uuid, text) to authenticated;

revoke all on function public.claim_recipient(uuid, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.claim_domain_slot(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.release_stale_recipients() from public, anon, authenticated;
grant execute on function public.claim_recipient(uuid, timestamptz, integer) to service_role;
grant execute on function public.claim_domain_slot(uuid, timestamptz) to service_role;
grant execute on function public.release_stale_recipients() to service_role;
