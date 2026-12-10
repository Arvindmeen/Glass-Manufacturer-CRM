// POST /functions/v1/members  { clientId, email, role }
// An owner adds a team member to a client. An existing account is added at once; a new address
// gets an account and an invitation email (or, when the email cannot be sent, a one-time
// invitation link the owner passes on). Sign-up is closed, so this is the way new people join.
import { adminClient, appUrl, CORS, json, UUID_RE } from '../_shared/http.ts'

const ROLES = ['owner', 'editor', 'viewer']
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

Deno.serve(async (req): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const clientId = String(body.clientId ?? '')
    const email = String(body.email ?? '').trim().toLowerCase()
    const role = String(body.role ?? 'editor')
    if (!UUID_RE.test(clientId) || !EMAIL_RE.test(email) || email.length > 254 || !ROLES.includes(role)) return json({ error: 'bad_request' }, 400)

    const admin = adminClient()
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: u, error: authErr } = token ? await admin.auth.getUser(token) : { data: { user: null }, error: null }
    if (authErr || !u.user) return json({ error: 'not_signed_in' }, 401)
    const { data: me } = await admin.from('client_members').select('role').eq('client_id', clientId).eq('user_id', u.user.id).maybeSingle()
    if (me?.role !== 'owner') return json({ error: 'not_allowed' }, 403)

    const { data: existing, error: lookErr } = await admin.rpc('user_id_by_email', { addr: email })
    if (lookErr) throw lookErr
    if (existing) {
      const { data: already } = await admin.from('client_members').select('role').eq('client_id', clientId).eq('user_id', existing).maybeSingle()
      if (already) return json({ error: 'already_member' }, 409)
      const { error } = await admin.from('client_members').insert({ client_id: clientId, user_id: existing, role })
      if (error) throw error
      return json({ ok: true, status: 'added' })
    }

    const redirectTo = `${appUrl()}/outreach`
    const data = { invited_by: u.user.id }
    let userId: string | null = null
    let link: string | null = null
    const sent = await admin.auth.admin.inviteUserByEmail(email, { redirectTo, data })
    if (!sent.error && sent.data.user) userId = sent.data.user.id
    else {
      // e.g. the email limit of the built-in mailer: hand the owner a link instead
      const gen = await admin.auth.admin.generateLink({ type: 'invite', email, options: { redirectTo, data } })
      if (gen.error || !gen.data.user) throw gen.error ?? new Error('invite failed')
      userId = gen.data.user.id
      link = gen.data.properties.action_link
    }
    const { error } = await admin.from('client_members').insert({ client_id: clientId, user_id: userId, role })
    if (error) throw error
    return json({ ok: true, status: link ? 'link' : 'invited', link })
  } catch (e) {
    console.error('members', e)
    return json({ error: 'server_error', message: e instanceof Error ? e.message : String(e) }, 500)
  }
})
