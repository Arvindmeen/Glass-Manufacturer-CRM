// POST /functions/v1/send-test  { clientId, templateId, domainId, leadId? }
// Renders the template exactly like a campaign email and sends it to the signed-in user's own
// address (never to the lead). Requires owner/editor access to the client.
import { adminClient, appUrl, CORS, functionsUrl, json, requireEditor, resendKey, tokenSecret, UUID_RE } from '../_shared/http.ts'
import { clientFromRow, domainFromRow, leadFromRow, productFromRow, templateFromRow } from '../_shared/outreach/rows.ts'
import { buildContext, renderTemplate } from '../_shared/outreach/template.ts'
import { composeEmail, footerProblems } from '../_shared/outreach/compose.ts'
import { ResendProvider } from '../_shared/outreach/resend.ts'
import { clickToken, unsubscribeToken } from '../_shared/outreach/tokens.ts'
import { replyAddress } from '../_shared/outreach/replies.ts'

const TEST_SENDS_PER_HOUR = 20

Deno.serve(async (req): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const { clientId, templateId, domainId, leadId } = body as Record<string, string | undefined>
    if (![clientId, templateId, domainId].every((v) => typeof v === 'string' && UUID_RE.test(v)) || (leadId && !UUID_RE.test(leadId))) {
      return json({ error: 'bad_request' }, 400)
    }
    const admin = adminClient()
    const auth = await requireEditor(req, admin, clientId!)
    if (!auth.ok) return auth.response
    const { user } = auth
    const sb = admin // authorised above; every read below is scoped to the client
    if (!user.email) return json({ error: 'no_user_email' }, 400)

    const [c, tp, dm, ld] = await Promise.all([
      sb.from('clients').select('*').eq('id', clientId!).single(),
      sb.from('templates').select('*').eq('id', templateId!).eq('client_id', clientId!).single(),
      sb.from('sending_domains').select('*').eq('id', domainId!).eq('client_id', clientId!).single(),
      leadId ? sb.from('leads').select('*').eq('id', leadId).eq('client_id', clientId!).single() : Promise.resolve({ data: null, error: null }),
    ])
    if (c.error || tp.error || dm.error || ld.error) return json({ error: 'not_found' }, 404)
    const client = clientFromRow(c.data)
    const template = templateFromRow(tp.data)
    const domain = domainFromRow(dm.data)
    const lead = ld.data ? leadFromRow(ld.data) : null
    const product = template.productId
      ? await sb.from('products').select('*').eq('id', template.productId).eq('client_id', client.id).maybeSingle().then((r) => (r.data ? productFromRow(r.data) : null))
      : null

    const footer = footerProblems(client)
    if (footer.length) return json({ error: 'footer_incomplete', fields: footer }, 422)

    const rendered = renderTemplate(template, buildContext({ lead, product, client, domain }))
    if (rendered.unknown.length) return json({ error: 'unknown_placeholders', list: rendered.unknown }, 422)
    if (rendered.missing.length) return json({ error: 'missing_values', list: rendered.missing }, 422)
    if (!rendered.subject) return json({ error: 'empty_subject' }, 422)

    const since = new Date(Date.now() - 3600_000).toISOString()
    const { count } = await admin.from('messages').select('id', { count: 'exact', head: true }).eq('kind', 'test').eq('sent_by', user.id).gte('created_at', since)
    if ((count ?? 0) >= TEST_SENDS_PER_HOUR) return json({ error: 'rate_limited', limit: TEST_SENDS_PER_HOUR }, 429)

    const key = await resendKey(admin, client.id)
    if (!key) return json({ error: 'no_provider_key' }, 422)

    const { data: msg, error: insErr } = await admin
      .from('messages')
      .insert({
        client_id: client.id, kind: 'test', lead_id: lead?.id ?? null, template_id: template.id, domain_id: domain.id,
        to_email: user.email, from_email: domain.fromEmail, subject: rendered.subject, links: rendered.links, sent_by: user.id,
      })
      .select('id')
      .single()
    if (insErr) throw insErr
    const messageId = msg.id as string

    const secret = tokenSecret()
    const ut = await unsubscribeToken(secret, messageId)
    const clickUrls = client.trackClicks
      ? await Promise.all(rendered.links.map(async (_l, i) => `${functionsUrl()}/click?t=${await clickToken(secret, messageId, i)}`))
      : undefined
    const email = composeEmail({
      rendered, client, domain, to: user.email, messageId, kind: 'test',
      unsubscribeUrl: `${appUrl()}/u/${ut}`,
      oneClickUrl: `${functionsUrl()}/unsubscribe?t=${ut}`,
      clickUrls,
      subjectPrefix: '[Test] ',
      replyTo: domain.receiveReplies ? await replyAddress(secret, messageId, domain.domain) : undefined,
    })

    const result = await new ResendProvider(key).send(email)
    await admin
      .from('messages')
      .update(result.ok
        ? { status: 'sent', provider_message_id: result.providerMessageId, sent_at: new Date().toISOString() }
        : { status: 'failed', error: result.error.slice(0, 500) })
      .eq('id', messageId)
    if (!result.ok) return json({ error: 'provider_error', message: result.error, status: result.status }, 502)
    return json({ ok: true, messageId, to: user.email, tracked: !!clickUrls })
  } catch (e) {
    console.error(e)
    return json({ error: 'server_error', message: (e as Error).message }, 500)
  }
})
