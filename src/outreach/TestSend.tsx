import { useState, useSyncExternalStore } from 'react'
import { AlertTriangle, Send } from 'lucide-react'
import { useT } from '../i18n'
import { toast } from '../components/uiHooks'
import { Select } from '../components/Dropdown'
import { useOutreach, useStoreStatus } from './store'
import { getAuth, subscribeAuth } from './backend/supabase'
import { fnErrorText, sendTest } from './backend/functions'
import type { Lead, SendingDomain } from './types'

/** "Test send to me" in the template editor: the saved template, rendered for the preview lead. */
export function TestSend({ footerOk = true, clientId, templateId, dirty, domains, lead }: { footerOk?: boolean; clientId: string; templateId?: string; dirty: boolean; domains: SendingDomain[]; lead: Lead | null }) {
  const t = useT()
  const status = useStoreStatus()
  const auth = useSyncExternalStore(subscribeAuth, getAuth)
  const usable = domains.filter((d) => d.active)
  const [domainId, setDomainId] = useState<string | undefined>(usable[0]?.id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const domain = usable.find((d) => d.id === domainId) ?? usable[0]
  const me = auth.status === 'signed-in' ? auth.session.user.email ?? '' : ''
  // said before the click: without the client's Resend key the server cannot send
  const hasKey = useOutreach().secrets.some((s) => s.clientId === clientId && s.provider === 'resend')

  const blocker =
    status.mode !== 'remote' ? t('out.test.needsSupabase') : !hasKey ? t('out.fn.no_provider_key') : !footerOk ? t('out.fn.footer_incomplete') : !templateId || dirty ? t('out.test.saveFirst') : !domain ? t('out.noDomains') : ''

  const send = async () => {
    if (blocker || !templateId || !domain) return
    setBusy(true)
    setError('')
    const r = await sendTest({ clientId, templateId, domainId: domain.id, leadId: lead?.id })
    setBusy(false)
    if (r.ok) toast(t('out.test.sent', { to: r.data.to }))
    else setError(fnErrorText(t, r.err))
  }

  return (
    <div className="test-send">
      <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {usable.length > 1 && (
          <Select variant="compact" label={t('out.test.domain')} value={domain?.id} options={usable.map((d) => ({ value: d.id, label: d.fromEmail }))} onChange={(v) => v && setDomainId(v)} />
        )}
        <button className="btn edit-only" onClick={send} disabled={!!blocker || busy}>
          <Send size={16} /> {busy ? t('out.test.sending') : t('out.tpl.testSend')}
        </button>
      </div>
      <span className="muted small">{blocker || t('out.test.hint', { to: me })}</span>
      {error && (
        <div className="issue danger" role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}
    </div>
  )
}
