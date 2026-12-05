-- Hardening: key status and key RPCs are for signed-in users only
-- (Postgres grants EXECUTE to PUBLIC by default on new functions).

revoke all on function public.client_secret_status(uuid) from public, anon;
grant execute on function public.client_secret_status(uuid) to authenticated;

revoke all on function public.set_client_secret(uuid, text, text) from public, anon;
revoke all on function public.delete_client_secret(uuid, text) from public, anon;
grant execute on function public.set_client_secret(uuid, text, text) to authenticated;
grant execute on function public.delete_client_secret(uuid, text) to authenticated;
