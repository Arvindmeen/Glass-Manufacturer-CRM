import { useState } from 'react'
import { Copy } from 'lucide-react'
import { useT } from '../i18n'
import { toast } from '../components/uiHooks'
import { setWebhookSecret, useOutreach } from './store'
import { WEBHOOK_SECRET_RE } from '../../supabase/functions/_shared/outreach/webhook.ts'

const FN_BASE = `${(import.meta.env.VITE_SUPABASE_URL ?? '').trim()}/functions/v1`
const WEBHOOK_EVENTS = ['email.delivered', 'email.bounced', 'email.complained', 'email.delivery_delayed', 'email.opened', 'email.clicked']

/** Client page: how to connect Resend events (bounces, complaints) and the signing secret. */
export function WebhookPanel({ clientId, hint }: { clientId: string; hint?: string }) {
  const t = useT()
  // replies (Resend inbound) arrive on the same webhook: list the event once a domain tracks them
  const receives = useOutreach().domains.some((d) => d.clientId === clientId && d.receiveReplies)
  const events = receives ? [...WEBHOOK_EVENTS, 'email.received'] : WEBHOOK_EVENTS
  const [value, setValue] = useState('')
  const [open, setOpen] = useState(!hint)
  const [busy, setBusy] = useState(false)
  const url = `${FN_BASE}/resend-webhook?client=${clientId}`
  const trimmed = value.trim()
  const invalid = trimmed !== '' && !WEBHOOK_SECRET_RE.test(trimmed)

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast(t('out.wh.copied'))
    } catch {
      toast(text)
    }
  }

  const save = async (secret: string | null) => {
    setBusy(true)
    try {
      await setWebhookSecret(clientId, secret)
      setValue('')
      setOpen(!secret)
      toast(secret ? t('out.key.saved') : t('out.key.removed'))
    } catch {
      toast(t('out.key.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card" style={{ padding: 14, display: 'grid', gap: 10 }}>
      <div className="row-gap">
        <span className={`chip${hint ? ' ok' : ' warn'}`}>{hint ? t('out.wh.connected', { hint }) : t('out.wh.notConnected')}</span>
        <span className="grow" />
        {hint && !open && (
          <>
            <button className="btn small edit-only" onClick={() => setOpen(true)}>
              {t('out.key.replace')}
            </button>
            <button className="btn small danger ghost edit-only" disabled={busy} onClick={() => confirm(t('common.confirmDelete')) && void save(null)}>
              {t('out.key.remove')}
            </button>
          </>
        )}
      </div>
      <ol className="small wh-steps">
        <li>
          {t('out.wh.step1')}
          <div className="row-gap" style={{ marginTop: 4 }}>
            <code className="code-chip wh-url">{url}</code>
            <button type="button" className="btn small ghost icon" onClick={() => void copy(url)} aria-label={t('out.wh.copy')} title={t('out.wh.copy')}>
              <Copy size={14} />
            </button>
          </div>
        </li>
        <li>
          {t('out.wh.step2')} <span className="muted">{events.join(', ')}</span>
        </li>
        <li>{t('out.wh.step3')}</li>
      </ol>
      {open && (
        <form
          className="row-gap edit-only"
          onSubmit={(e) => {
            e.preventDefault()
            if (trimmed && !invalid && !busy) void save(trimmed)
          }}
        >
          <input className="input" style={{ flex: 1, minWidth: 200 }} type="password" autoComplete="off" spellCheck={false} placeholder="whsec_…" value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={invalid} />
          <button className="btn primary" disabled={!trimmed || invalid || busy}>
            {t('out.key.save')}
          </button>
        </form>
      )}
      {invalid && <span className="small" style={{ color: 'var(--danger)' }}>{t('out.wh.invalid')}</span>}
      <span className="muted small">{t('out.wh.what')}</span>
    </div>
  )
}
