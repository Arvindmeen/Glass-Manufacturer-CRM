-- Outreach tool, phase 3: products and email templates per client.
-- Template syntax: docs/TEMPLATES.md. A campaign (phase 6) picks one or more templates;
-- they are rotated across leads as variants.

create table public.products (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null references public.clients(id) on delete cascade,
  name         text not null check (length(trim(name)) > 0),
  description  text not null default '',
  features     text[] not null default '{}',
  -- [{ "label": "Demo video", "url": "https://…" }, …]
  links        jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array'),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index products_client_idx on public.products(client_id);

create table public.templates (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null references public.clients(id) on delete cascade,
  name         text not null check (length(trim(name)) > 0),
  subject      text not null default '',
  body         text not null default '',
  -- Product used for {{product.*}} when the campaign does not choose one.
  product_id   uuid references public.products(id) on delete set null,
  archived     boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index templates_client_idx on public.templates(client_id);

create trigger products_touch  before update on public.products  for each row execute function public.touch_updated_at();
create trigger templates_touch before update on public.templates for each row execute function public.touch_updated_at();

alter table public.products  enable row level security;
alter table public.templates enable row level security;

create policy products_select on public.products for select using (public.is_client_member(client_id));
create policy products_write  on public.products for all
  using (public.is_client_member(client_id, 'editor'))
  with check (public.is_client_member(client_id, 'editor'));

create policy templates_select on public.templates for select using (public.is_client_member(client_id));
create policy templates_write  on public.templates for all
  using (public.is_client_member(client_id, 'editor'))
  with check (public.is_client_member(client_id, 'editor'));
