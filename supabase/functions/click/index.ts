// GET /functions/v1/click?t=<token>  → records the click and redirects (302) to the link.
// Public (no JWT). The token is signed and names only a message + link index; the target URL
// comes from the stored message, so this cannot be abused as an open redirect.
import { adminClient, text, tokenSecret } from '../_shared/http.ts'
import { readClickToken } from '../_shared/outreach/tokens.ts'

Deno.serve(async (req): Promise<Response> => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return text('Method not allowed', 405)
  try {
    const t = new URL(req.url).searchParams.get('t') ?? ''
    const tok = await readClickToken(tokenSecret(), t)
    if (!tok) return text('Invalid link', 400)
    const admin = adminClient()
    const { data: msg } = await admin.from('messages').select('id, client_id, links').eq('id', tok.messageId).maybeSingle()
    const url = (msg?.links as { url?: string }[] | undefined)?.[tok.index]?.url
    if (!msg || !url || !/^https?:\/\//i.test(url)) return text('Link not found', 404)
    if (req.method === 'GET') {
      const { error } = await admin.from('link_clicks').insert({
        message_id: msg.id, client_id: msg.client_id, link_index: tok.index, url,
        user_agent: (req.headers.get('user-agent') ?? '').slice(0, 300),
      })
      if (error) console.error('click insert', error.message) // still redirect
    }
    return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
  } catch (e) {
    console.error(e)
    return text('Error', 500)
  }
})
