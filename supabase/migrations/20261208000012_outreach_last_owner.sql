-- A client always keeps at least one owner: removing or demoting the last owner would leave a client
-- nobody can manage (members, keys, deleting it). Allowed when the client itself or the user account is
-- being deleted (the membership goes away with it).
create or replace function public.keep_last_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.role <> 'owner' or (tg_op = 'UPDATE' and new.role = 'owner' and new.client_id = old.client_id) then
    return coalesce(new, old);
  end if;
  if not exists (select 1 from public.clients where id = old.client_id) then return coalesce(new, old); end if;
  if not exists (select 1 from auth.users where id = old.user_id) then return coalesce(new, old); end if;
  if not exists (
    select 1 from public.client_members
    where client_id = old.client_id and role = 'owner' and user_id <> old.user_id
  ) then
    raise exception 'last_owner: a client needs at least one owner' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;

revoke all on function public.keep_last_owner() from public, anon, authenticated;

drop trigger if exists client_members_keep_owner on public.client_members;
create trigger client_members_keep_owner before delete or update on public.client_members
  for each row execute function public.keep_last_owner();
