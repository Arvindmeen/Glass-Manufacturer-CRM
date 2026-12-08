-- Block list per campaign, and whole domains on both block lists.
--
-- An entry is either an address (`hans@firma.ch`) or a whole domain (`@firma.ch`, which also covers
-- its subdomains such as `@mail.firma.ch`). The client's suppression list (never email again, all
-- campaigns) already stores entries as text, so it takes `@firma.ch` entries without a change;
-- campaign_blocks hold the ones that apply to one campaign only.

-- a block must name a campaign of the same client
alter table public.campaigns add constraint campaigns_id_client_key unique (id, client_id);

create table public.campaign_blocks (
  campaign_id  uuid not null,
  client_id    uuid not null references public.clients(id) on delete cascade,
  entry        text not null check (entry = lower(entry) and entry ~ '^[^@\s]*@[a-z0-9.-]+\.[a-z]{2,}$'),
  note         text not null default '',
  created_at   timestamptz not null default now(),
  primary key (campaign_id, entry),
  foreign key (campaign_id, client_id) references public.campaigns(id, client_id) on delete cascade
);
create index campaign_blocks_client_idx on public.campaign_blocks (client_id);

alter table public.campaign_blocks enable row level security;
create policy campaign_blocks_select on public.campaign_blocks for select using (public.is_client_member(client_id));
-- editors may block at any time, also while the campaign runs (that is the point: someone says "stop")
create policy campaign_blocks_write on public.campaign_blocks for all
  using (public.is_client_member(client_id, 'editor'))
  with check (public.is_client_member(client_id, 'editor'));

-- the send queue may skip a blocked recipient with reason 'blocked' (campaign list) next to 'suppressed'
grant select, insert, update, delete on public.campaign_blocks to authenticated;
