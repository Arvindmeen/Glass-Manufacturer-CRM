// POST /functions/v1/resend-webhook?client=<client id>
// Receives Resend events for one client (each client has its own Resend account and webhook
// signing secret, saved in the app as "resend_webhook"). Checks the Svix signature, logs the
// event per email, updates the message status, puts hard bounces and complaints on the client's
// suppression list and pauses the campaign when its bounce or complaint rate passes the limit.
// email.received (replies through Resend inbound) is handled in inbound.ts.
import { adminClient, json, UUID_RE } from '../_shared/http.ts'
import { nextStatus, parseEvent, pauseDecision, verifyWebhook, type ResendEvent } from '../_shared/outreach/webhook.ts'
import { clientFromRow } from '../_shared/outreach/rows.ts'
import { handleInbound } from './inbound.ts'

const COUNTED = ['sent', 'delivered', 'bounced', 'complained']

Deno.serve(async (req): Promise<Response> => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  try {
    const clientId = new URL(req.url).searchParams.get('client') ?? ''
    if (!UUID_RE.test(clientId)) return json({ error: 'bad_client' }, 400)
    const admin = adminClient()
    const { data: sec } = await admin.from('client_secrets').select('api_key').eq('client_id', clientId).eq('provider', 'resend_webhook').maybeSingle()
    if (!sec?.api_key) return json({ error: 'no_webhook_secret' }, 401)

    const body = await req.text()
    const ok = await verifyWebhook(String(sec.api_key), {
      id: req.headers.get('svix-id'),
      timestamp: req.headers.get('svix-timestamp'),
      signature: req.headers.get('svix-signature'),
    }, body)
    if (!ok) return json({ error: 'bad_signature' }, 401)

    let raw: ResendEvent
    try {
      raw = JSON.parse(body)
    } catch {
      return json({ error: 'bad_json' }, 400)
    }
    if (raw.type === 'email.received') return await handleInbound(admin, clientId, raw)
    // events of forwarded replies are not campaign emails
    const tags = raw.data?.tags
    const kindTag = Array.isArray(tags) ? (tags as { name?: string; value?: string }[]).find((x) => x?.name === 'kind')?.value : (tags as Record<string, string> | undefined)?.kind
    if (kindTag === 'reply_forward') return json({ ok: true, ignored: 'reply_forward' })
    const ev = parseEvent(raw)
    if (!ev) return json({ ok: true, ignored: raw.type ?? 'unknown' })

    const { data: msg } = await admin.from('messages').select('*').eq('provider_message_id', ev.providerMessageId).eq('client_id', clientId).maybeSingle()
    if (!msg) {
      // Our row may not have its provider id yet (race right after sending): ask Resend to retry
      // for a few minutes; older unknown events (emails not sent by this tool) are acknowledged.
      const age = Date.now() - new Date(ev.occurredAt).getTime()
      return age < 10 * 60_000 ? json({ error: 'unknown_message_retry' }, 503) : json({ ok: true, ignored: 'unknown_message' })
    }

    const { error: insErr } = await admin.from('message_events').insert({
      message_id: msg.id, client_id: clientId, type: ev.type, provider_event_id: req.headers.get('svix-id'), occurred_at: ev.occurredAt, data: ev.detail,
    })
    if (insErr) {
      if (insErr.code === '23505') return json({ ok: true, duplicate: true }) // same delivery twice
      throw insErr
    }

    const patch: Record<string, unknown> = {}
    // A soft (temporary) bounce is only logged: the email may still arrive, so it neither marks the
    // message as bounced nor counts towards the bounce rate that pauses a campaign.
    const softBounce = ev.type === 'bounced' && !ev.hardBounce
    const status = softBounce ? String(msg.status) : nextStatus(String(msg.status), ev.type)
    if (status !== msg.status) patch.status = status
    if (ev.type === 'delivered' && !msg.delivered_at) patch.delivered_at = ev.occurredAt
    if (ev.type === 'opened' && !msg.opened_at) patch.opened_at = ev.occurredAt
    if (ev.type === 'bounced') {
      patch.bounced_at = ev.occurredAt
      patch.bounce_type = ev.hardBounce ? 'hard' : 'soft'
    }
    if (ev.type === 'complained') patch.complained_at = ev.occurredAt
    if (Object.keys(patch).length) await admin.from('messages').update(patch).eq('id', msg.id)

    const suppress = ev.type === 'complained' ? 'complaint' : ev.type === 'bounced' && ev.hardBounce ? 'bounce' : null
    if (suppress && msg.kind === 'campaign') {
      await admin.from('suppressions').upsert(
        { client_id: clientId, email: String(msg.to_email).toLowerCase(), reason: suppress, source_message_id: msg.id },
        { onConflict: 'client_id,email', ignoreDuplicates: true },
      )
    }

    let paused: string | null = null
    if (((ev.type === 'bounced' && !softBounce) || ev.type === 'complained') && msg.campaign_id) {
      const [{ data: cRow }, { data: rows }] = await Promise.all([
        admin.from('clients').select('*').eq('id', clientId).single(),
        admin.from('messages').select('status').eq('campaign_id', msg.campaign_id).eq('kind', 'campaign').in('status', COUNTED),
      ])
      const statuses = (rows ?? []).map((r) => String(r.status))
      const client = clientFromRow(cRow)
      const d = pauseDecision(
        { sent: statuses.length, bounced: statuses.filter((s) => s === 'bounced').length, complained: statuses.filter((s) => s === 'complained').length },
        client,
      )
      if (d.pause) {
        const { data: upd } = await admin.from('campaigns').update({ status: 'paused', pause_reason: d.reason }).eq('id', msg.campaign_id).eq('status', 'running').select('id')
        if (upd?.length) paused = d.reason
      }
    }
    return json({ ok: true, type: ev.type, paused })
  } catch (e) {
    console.error(e)
    return json({ error: 'server_error' }, 500)
  }
})
