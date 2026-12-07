-- Outreach tool, phase 7: provider events per email (Resend webhooks), timestamps on messages.
-- Written by edge functions only (service role); members of the client can read them.

create table public.message_events (
  id                 bigint generated always as identity primary key,
  message_id         uuid references public.messages(id) on delete cascade,
  client_id          uuid not null references public.clients(id) on delete cascade,
  -- sent | delivered | delivery_delayed | bounced | complained | opened | clicked | failed | unsubscribed
  type               text not null,
  provider_event_id  text,                 -- svix-id: the same webhook delivered twice is stored once
  occurred_at        timestamptz not null default now(),
  data               jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now()
);
create unique index message_events_provider_uq on public.message_events (provider_event_id) where provider_event_id is not null;
create index message_events_message_idx on public.message_events (message_id, occurred_at);
create index message_events_client_idx on public.message_events (client_id, type, occurred_at);

alter table public.messages add column if not exists delivered_at  timestamptz;
alter table public.messages add column if not exists opened_at     timestamptz;   -- first open (indicator only)
alter table public.messages add column if not exists bounced_at    timestamptz;
alter table public.messages add column if not exists complained_at timestamptz;
alter table public.messages add column if not exists bounce_type   text not null default '';
create index if not exists messages_campaign_idx on public.messages (campaign_id) where campaign_id is not null;

alter table public.message_events enable row level security;
create policy message_events_select on public.message_events for select using (public.is_client_member(client_id));
