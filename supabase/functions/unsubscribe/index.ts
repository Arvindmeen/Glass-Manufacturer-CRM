// Unsubscribe endpoint. Public (no JWT).
//   GET  ?t=<token>          → 302 to the confirmation page in the app (GET never unsubscribes:
//                              link scanners open links without the recipient's intent)
//   POST ?t=<token>          → RFC 8058 one-click from the mail client (List-Unsubscribe-Post)
//   POST {"t": "<token>"}    → confirmation button on the app page
// Adds the address to the client's suppression list. Test emails are not recorded.
import { adminClient, appUrl, CORS, json, tokenSecret } from '../_shared/http.ts'
import { readUnsubscribeToken } from '../_shared/outreach/tokens.ts'

Deno.serve(async (req): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const url = new URL(req.url)
  let t = url.searchParams.get('t') ?? ''
  if (req.method === 'GET') {
    return new Response(null, { status: 302, headers: { Location: `${appUrl()}/u/${encodeURIComponent(t)}`, 'Cache-Control': 'no-store' } })
  }
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  try {
    if (!t && (req.headers.get('content-type') ?? '').includes('application/json')) {
      const body = (await req.json().catch(() => ({}))) as { t?: unknown }
      t = typeof body.t === 'string' ? body.t : ''
    }
    const tok = await readUnsubscribeToken(tokenSecret(), t)
    if (!tok) return json({ error: 'invalid_token' }, 400)
    const admin = adminClient()
    const { data: msg } = await admin.from('messages').select('id, client_id, kind, to_email').eq('id', tok.messageId).maybeSingle()
    if (!msg) return json({ error: 'not_found' }, 404)
    const { data: client } = await admin.from('clients').select('name, company_name').eq('id', msg.client_id).maybeSingle()
    const company = (client?.company_name as string) || (client?.name as string) || ''
    if (msg.kind === 'test') return json({ ok: true, test: true, company })
    const { error } = await admin
      .from('suppressions')
      .upsert(
        { client_id: msg.client_id, email: String(msg.to_email).toLowerCase(), reason: 'unsubscribe', source_message_id: msg.id },
        { onConflict: 'client_id,email', ignoreDuplicates: true },
      )
    if (error) throw error
    await admin.from('message_events').insert({ message_id: msg.id, client_id: msg.client_id, type: 'unsubscribed', data: { via: t === url.searchParams.get('t') ? 'one_click' : 'page' } })
    return json({ ok: true, company })
  } catch (e) {
    console.error(e)
    return json({ error: 'server_error' }, 500)
  }
})
