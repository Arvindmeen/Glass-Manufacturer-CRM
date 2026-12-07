// email.received (Resend inbound): a reply to a campaign or test email.
// Fetch the content, match it to the email (unique Reply-To token, else the sender address),
// store it, stop further emails to the lead (real replies only), forward it to the client's mailbox.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { json, resendKey, tokenSecret } from '../_shared/http.ts'
import { ResendProvider } from '../_shared/outreach/resend.ts'
import { domainFromRow } from '../_shared/outreach/rows.ts'
import { findReplyToken, forwardEmail, htmlToText, isAutoReply, parseAddress, replySnippet } from '../_shared/outreach/replies.ts'
import type { ResendEvent } from '../_shared/outreach/webhook.ts'

const MAX_ORIGINAL = 15 * 1024 * 1024 // attach the original .eml up to this size

const strs = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : [])

function base64(bytes: Uint8Array) {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

export async function handleInbound(admin: SupabaseClient, clientId: string, raw: ResendEvent): Promise<Response> {
  const data = raw.data ?? {}
  const emailId = String(data.email_id ?? '')
  if (!emailId) return json({ ok: true, ignored: 'no_email_id' })

  const { data: dup } = await admin.from('replies').select('id').eq('client_id', clientId).eq('provider_email_id', emailId).maybeSingle()
  if (dup) return json({ ok: true, duplicate: true })

  const key = await resendKey(admin, clientId)
  if (!key) return json({ error: 'no_provider_key' }, 503) // Resend retries; the email stays stored there
  const provider = new ResendProvider(key)
  const r = await provider.getReceived(emailId) // throws → 500 → Resend retries

  const sender = parseAddress(r.headers['from'] || r.from)
  const { data: dRows } = await admin.from('sending_domains').select('*').eq('client_id', clientId)
  const domains = (dRows ?? []).map(domainFromRow)
  // never answer ourselves (our own forwards, bounces of forwards)
  if (domains.some((d) => sender.email.endsWith(`@${d.domain}`))) return json({ ok: true, ignored: 'own_domain' })

  const addresses = [...r.to, ...r.cc, ...r.receivedFor, ...strs(data.to), ...strs(data.received_for)]
  const token = await findReplyToken(tokenSecret(), addresses)
  let msg: Record<string, unknown> | null = null
  let matchedBy: '' | 'token' | 'sender' = ''
  if (token) {
    const { data: m } = await admin.from('messages').select('*').eq('id', token.messageId).eq('client_id', clientId).maybeSingle()
    if (m) [msg, matchedBy] = [m, 'token']
  }
  if (!msg && sender.email) {
    const since = new Date(Date.now() - 180 * 86400_000).toISOString()
    const { data: m } = await admin
      .from('messages')
      .select('*')
      .eq('client_id', clientId)
      .ilike('to_email', sender.email.replace(/[\\%_]/g, (c) => `\\${c}`))
      .neq('status', 'failed')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (m) [msg, matchedBy] = [m, 'sender']
  }

  const auto = isAutoReply(r.subject, r.headers)
  const text = r.text ?? (r.html ? htmlToText(r.html) : '')
  const snippet = replySnippet(text)
  const receivedAt = String(data.created_at ?? raw.created_at ?? new Date().toISOString())
  const hosts = addresses.map((a) => parseAddress(a).email.split('@')[1] ?? '')
  const domain =
    domains.find((d) => d.id === msg?.domain_id) ?? domains.find((d) => d.domain === token?.host) ?? domains.find((d) => hosts.includes(d.domain)) ?? null

  const { data: rep, error: insErr } = await admin
    .from('replies')
    .insert({
      client_id: clientId, message_id: msg?.id ?? null, campaign_id: msg?.campaign_id ?? null, lead_id: msg?.lead_id ?? null, template_id: msg?.template_id ?? null,
      provider_email_id: emailId, from_email: sender.email, from_name: sender.name, to_email: r.to[0] ?? '', subject: r.subject, snippet,
      auto_reply: auto, matched_by: matchedBy, received_at: receivedAt,
    })
    .select('id')
    .single()
  if (insErr) {
    if (insErr.code === '23505') return json({ ok: true, duplicate: true })
    throw insErr
  }

  let stopped = 0
  if (msg) {
    await admin.from('message_events').insert({
      message_id: msg.id, client_id: clientId, type: auto ? 'auto_reply' : 'replied', provider_event_id: `inbound:${emailId}`, occurred_at: receivedAt,
      data: { from: sender.email, subject: r.subject, snippet },
    })
    if (!auto) {
      if (!msg.replied_at) await admin.from('messages').update({ replied_at: receivedAt }).eq('id', msg.id)
      // a lead that answered gets no further campaign emails
      let q = admin.from('campaign_recipients').update({ status: 'skipped', skip_reason: 'replied' }).eq('client_id', clientId).eq('status', 'queued')
      q = msg.lead_id ? q.eq('lead_id', msg.lead_id) : q.eq('email', String(msg.to_email).toLowerCase())
      const { data: st } = await q.select('id')
      stopped = st?.length ?? 0
    }
  }

  // forward to the client's mailbox
  let forwardedTo = ''
  let forwardError = ''
  const target = (domain?.forwardTo || domain?.replyTo || '').trim().toLowerCase()
  if (!domain) forwardError = 'no_domain'
  else if (!target) forwardError = 'no_forward_address'
  else if (target.endsWith(`@${domain.domain}`)) forwardError = 'forward_loop'
  else {
    const context: string[] = []
    if (msg?.campaign_id) {
      const { data: c } = await admin.from('campaigns').select('name').eq('id', msg.campaign_id).maybeSingle()
      if (c?.name) context.push(String(c.name))
    } else if (msg?.kind === 'test') context.push('Test')
    if (msg?.lead_id) {
      const { data: l } = await admin.from('leads').select('company_name').eq('id', msg.lead_id).maybeSingle()
      if (l?.company_name) context.push(String(l.company_name))
    }
    let original: { filename: string; content: string } | undefined
    if (r.rawUrl && r.attachments.length && r.attachments.reduce((n, a) => n + a.size, 0) < MAX_ORIGINAL) {
      try {
        const res = await fetch(r.rawUrl)
        const buf = new Uint8Array(await res.arrayBuffer())
        if (res.ok && buf.length < MAX_ORIGINAL) original = { filename: 'original.eml', content: base64(buf) }
      } catch (e) {
        console.error('raw download', e)
      }
    }
    const sent = await provider.send(
      forwardEmail({
        from: { name: domain.fromName, email: domain.fromEmail }, to: target, sender, subject: r.subject, html: r.html, text: r.text,
        autoReply: auto, context: context.join(' · '), receivedId: emailId, original,
      }),
    )
    if (sent.ok) forwardedTo = target
    else forwardError = sent.error.slice(0, 300)
  }
  await admin.from('replies').update({ forwarded_to: forwardedTo, forward_error: forwardError }).eq('id', rep.id)

  return json({ ok: true, type: 'received', matched: matchedBy || null, auto, stopped, forwarded: Boolean(forwardedTo) })
}
