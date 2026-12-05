-- Outreach tool, phase 4: owners can remove a provider key (the table itself stays unreadable).

create or replace function public.delete_client_secret(cid uuid, prov text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_client_member(cid, 'owner') then
    raise exception 'not allowed';
  end if;
  delete from public.client_secrets where client_id = cid and provider = prov;
end $$;

revoke all on function public.delete_client_secret(uuid, text) from public, anon;
grant execute on function public.delete_client_secret(uuid, text) to authenticated;

-- An empty key is never valid.
alter table public.client_secrets add constraint client_secrets_key_not_empty check (length(api_key) > 0);
