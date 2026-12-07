-- Outreach tool, phase 5: sent-message log, link clicks, suppression list, click-tracking switch.
-- messages and link_clicks are written only by edge functions (service role); members can read them.

alter table public.clients add column if not exists track_clicks boolean not null default true;

-- ---------- messages: one row per email handed to the provider ----------
create table public.messages (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references public.clients(id) on delete cascade,
  kind                text not null default 'campaign' check (kind in ('test', 'campaign')),
  lead_id             uuid references public.leads(id) on delete set null,
  template_id         uuid references public.templates(id) on delete set null,
  domain_id           uuid references public.sending_domains(id) on delete set null,
  to_email            text not null,
  from_email          text not null default '',
  subject             text not null default '',
  -- Links of the email by index ([{url, label}]); click tokens carry only the index.
  links               jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array'),
  provider            text not null default 'resend',
  provider_message_id text,
  status              text not null default 'queued'
                        check (status in ('queued', 'sent', 'failed', 'delivered', 'bounced', 'complained')),
  error               text not null default '',
  sent_by             uuid references auth.users(id) on delete set null,
  created_at          timestamptz not null default now(),
  sent_at             timestamptz
);
create index messages_client_idx on public.messages (client_id, created_at desc);
create index messages_provider_idx on public.messages (provider_message_id) where provider_message_id is not null;
create index messages_test_rate_idx on public.messages (sent_by, created_at) where kind = 'test';

-- ---------- link clicks (via the click redirect) ----------
create table public.link_clicks (
  id          bigint generated always as identity primary key,
  message_id  uuid not null references public.messages(id) on delete cascade,
  client_id   uuid not null references public.clients(id) on delete cascade,
  link_index  integer not null check (link_index >= 0),
  url         text not null,
  user_agent  text not null default '',
  clicked_at  timestamptz not null default now()
);
create index link_clicks_message_idx on public.link_clicks (message_id);
create index link_clicks_client_idx on public.link_clicks (client_id, clicked_at desc);

-- ---------- suppression list: never email these addresses again (per client) ----------
create table public.suppressions (
  client_id          uuid not null references public.clients(id) on delete cascade,
  email              text not null check (email = lower(email) and email <> ''),
  reason             text not null check (reason in ('unsubscribe', 'bounce', 'complaint', 'manual')),
  source_message_id  uuid references public.messages(id) on delete set null,
  note               text not null default '',
  created_at         timestamptz not null default now(),
  primary key (client_id, email)
);

-- ---------- row level security ----------
alter table public.messages     enable row level security;
alter table public.link_clicks  enable row level security;
alter table public.suppressions enable row level security;

create policy messages_select on public.messages for select using (public.is_client_member(client_id));
create policy clicks_select   on public.link_clicks for select using (public.is_client_member(client_id));
create policy suppressions_select on public.suppressions for select using (public.is_client_member(client_id));
create policy suppressions_write  on public.suppressions for all
  using (public.is_client_member(client_id, 'editor'))
  with check (public.is_client_member(client_id, 'editor'));
