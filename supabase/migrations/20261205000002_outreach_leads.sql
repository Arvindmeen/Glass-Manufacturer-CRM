-- Outreach tool, phase 2: leads (companies) per client.
-- Import schema: docs/LEAD_IMPORT_SCHEMA.md (snake_case column names match the import file).

create table public.leads (
  id             uuid primary key default gen_random_uuid(),
  client_id      uuid not null references public.clients(id) on delete cascade,
  company_name   text not null check (length(trim(company_name)) > 0),
  uid            text not null default '',      -- Swiss UID, CHE-123.456.789
  legal_form     text not null default '',      -- AG, GmbH, Einzelunternehmen …
  address        text not null default '',      -- street, ZIP and town in one line
  canton         text not null default '',      -- two-letter code, BE, ZH …
  purpose        text not null default '',      -- Zweck from the commercial register
  website        text not null default '',
  email          text not null default '',      -- generic or contact address used for sending
  contact_name   text not null default '',
  source         text not null default '',      -- zefix, simap, manual, research …
  research_note  text not null default '',
  tags           text[] not null default '{}',
  custom         jsonb not null default '{}'::jsonb check (jsonb_typeof(custom) = 'object'),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (email = '' or email ~* '^[^\s@]+@[^\s@]+\.[a-z]{2,}$')
);

-- Dedup: one lead per email address per client (case-insensitive); leads without email are allowed.
create unique index leads_client_email_uq on public.leads (client_id, lower(email)) where email <> '';
create index leads_client_idx on public.leads (client_id);
create index leads_client_canton_idx on public.leads (client_id, canton);
create index leads_custom_gin on public.leads using gin (custom);

create trigger leads_touch before update on public.leads
  for each row execute function public.touch_updated_at();

alter table public.leads enable row level security;
create policy leads_select on public.leads for select using (public.is_client_member(client_id));
create policy leads_write  on public.leads for all
  using (public.is_client_member(client_id, 'editor'))
  with check (public.is_client_member(client_id, 'editor'));
