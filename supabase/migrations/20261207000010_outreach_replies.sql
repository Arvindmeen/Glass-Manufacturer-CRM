-- Outreach tool, phase 9: reply tracking via Resend inbound.
-- Each sending domain can receive replies (MX record on the sending subdomain → Resend); campaign
-- emails then carry a unique Reply-To there. Replies are stored, matched to the email, forwarded to
-- the client's mailbox, and stop further emails to the lead. Written by edge functions only.

alter table public.sending_domains add column if not exists receive_replies boolean not null default false;
alter table public.sending_domains add column if not exists forward_to text not null default '';  -- '' = the Reply-To address

alter table public.messages add column if not exists replied_at timestamptz;  -- first real (not automatic) reply

create table public.replies (
  id                 uuid primary key default gen_random_uuid(),
  client_id          uuid not null references public.clients(id) on delete cascade,
  message_id         uuid references public.messages(id) on delete set null,
  campaign_id        uuid references public.campaigns(id) on delete set null,
  lead_id            uuid references public.leads(id) on delete set null,
  template_id        uuid references public.templates(id) on delete set null,
  provider_email_id  text not null,        -- Resend received email id (the same webhook twice is stored once)
  from_email         text not null default '',
  from_name          text not null default '',
  to_email           text not null default '',
  subject            text not null default '',
  snippet            text not null default '',
  auto_reply         boolean not null default false,
  matched_by         text not null default '' check (matched_by in ('', 'token', 'sender')),
  forwarded_to       text not null default '',
  forward_error      text not null default '',
  received_at        timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  unique (client_id, provider_email_id)
);
create index replies_client_idx on public.replies (client_id, received_at);
create index replies_campaign_idx on public.replies (campaign_id) where campaign_id is not null;
create index replies_lead_idx on public.replies (lead_id) where lead_id is not null;

alter table public.replies enable row level security;
create policy replies_select on public.replies for select using (public.is_client_member(client_id));
