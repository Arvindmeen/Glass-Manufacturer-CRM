-- Phase 6 test fix: a queued recipient may only point at a lead and a template of its own client.
-- (The send-queue function also checks this; the policy makes sure such a row can never be created.)
drop policy if exists recipients_insert on public.campaign_recipients;
create policy recipients_insert on public.campaign_recipients for insert
  with check (
    public.is_client_member(client_id, 'editor')
    and exists (select 1 from public.campaigns c where c.id = campaign_id and c.client_id = campaign_recipients.client_id and c.status = 'draft')
    and (lead_id is null or exists (select 1 from public.leads l where l.id = lead_id and l.client_id = campaign_recipients.client_id))
    and (template_id is null or exists (select 1 from public.templates t where t.id = template_id and t.client_id = campaign_recipients.client_id))
  );
