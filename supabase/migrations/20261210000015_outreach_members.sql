-- Team members of a client: list them with their email, let any member leave, and let the
-- `members` edge function find an account by email (service role only).

-- Members of a client with their sign-in email; only for members of that client.
create or replace function public.client_members_list(cid uuid)
returns table (user_id uuid, email text, role text, created_at timestamptz, is_me boolean)
language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text, m.role, m.created_at, m.user_id = auth.uid()
  from public.client_members m
  join auth.users u on u.id = m.user_id
  where m.client_id = cid and public.is_client_member(cid)
  order by case m.role when 'owner' then 0 when 'editor' then 1 else 2 end, u.email;
$$;

revoke all on function public.client_members_list(uuid) from public, anon;
grant execute on function public.client_members_list(uuid) to authenticated;

-- Any member may leave a client (owners still change and remove others; keep_last_owner applies).
drop policy if exists members_leave on public.client_members;
create policy members_leave on public.client_members for delete using (user_id = auth.uid());

-- Account id for an email (the edge function adds existing accounts directly).
create or replace function public.user_id_by_email(addr text)
returns uuid
language sql stable security definer set search_path = public as $$
  select id from auth.users where lower(email) = lower(trim(addr)) limit 1;
$$;

revoke all on function public.user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.user_id_by_email(text) to service_role;
