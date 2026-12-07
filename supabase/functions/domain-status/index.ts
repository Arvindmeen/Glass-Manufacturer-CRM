// POST /functions/v1/domain-status  { clientId }
// Asks Resend for the verification state of the client's sending domains and stores it
// (sending_domains.provider_status). Requires owner/editor access.
import { adminClient, CORS, json, requireEditor, resendKey, UUID_RE } from '../_shared/http.ts'
import { ResendProvider } from '../_shared/outreach/resend.ts'

Deno.serve(async (req): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  try {
    const { clientId } = (await req.json().catch(() => ({}))) as { clientId?: string }
    if (typeof clientId !== 'string' || !UUID_RE.test(clientId)) return json({ error: 'bad_request' }, 400)
    const admin = adminClient()
    const auth = await requireEditor(req, admin, clientId)
    if (!auth.ok) return auth.response
    const key = await resendKey(admin, clientId)
    if (!key) return json({ error: 'no_provider_key' }, 422)

    let remote
    try {
      remote = await new ResendProvider(key).listDomains()
    } catch (e) {
      const code = (e as { code?: string }).code
      return json({ error: code === 'restricted_api_key' ? 'restricted_key' : 'provider_error', message: (e as Error).message }, 502)
    }
    const { data: domains } = await admin.from('sending_domains').select('id, domain').eq('client_id', clientId)
    const out: { domain: string; status: string; found: boolean }[] = []
    for (const d of domains ?? []) {
      const match = remote.find((r) => r.name === String(d.domain).toLowerCase())
      const status = match?.status ?? 'pending'
      await admin.from('sending_domains').update({ provider_status: status, provider_domain_id: match?.providerDomainId ?? null }).eq('id', d.id)
      out.push({ domain: d.domain, status, found: !!match })
    }
    return json({ ok: true, domains: out })
  } catch (e) {
    console.error(e)
    return json({ error: 'server_error', message: (e as Error).message }, 500)
  }
})
