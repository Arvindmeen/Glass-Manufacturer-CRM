import { useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { AlertTriangle, ChevronRight, FileText, Megaphone, Package, Pencil, Plus, RefreshCw, ShieldOff, Users } from 'lucide-react'
import { WebhookPanel } from './WebhookPanel'
import { MembersPanel } from './MembersPanel'
import { useLocale, useT } from '../i18n'
import { PageHead, Section } from '../components/ui'
import { toast } from '../components/uiHooks'
import { ClientForm, DomainForm } from './forms'
import { weekdayLabels } from './format'
import { reloadRemote, removeResendKey, setActiveClientId, setResendKey, useActiveClientId, useOutreach, useStoreStatus } from './store'
import { checkDomainStatus, fnErrorText } from './backend/functions'
import { footerProblems } from '../../supabase/functions/_shared/outreach/compose.ts'
import type { SendingDomain } from './types'
import { isSubdomain, RESEND_KEY_RE } from './validate'

/** /outreach/clients/:id: one client's sender details, sending rules, domains and API key. */
export function OutreachClientPage() {
  const { id } = useParams()
  const t = useT()
  const locale = useLocale()
  const { clients, domains, secrets, leads, products, templates, campaigns, suppressions } = useOutreach()
  const activeId = useActiveClientId()
  const [editing, setEditing] = useState(false)
  const [domainForm, setDomainForm] = useState<SendingDomain | 'new' | null>(null)
  const remote = useStoreStatus().mode === 'remote'
  const [checking, setChecking] = useState(false)

  const client = clients.find((c) => c.id === id)
  if (!client) return <Navigate to="/outreach" replace />

  const own = domains.filter((d) => d.clientId === client.id).sort((a, b) => a.domain.localeCompare(b.domain))
  const capacity = own.filter((d) => d.active).reduce((n, d) => n + d.dailyLimit, 0)
  const secret = secrets.find((s) => s.clientId === client.id && s.provider === 'resend')
  const webhookSecret = secrets.find((s) => s.clientId === client.id && s.provider === 'resend_webhook')
  const leadCount = leads.filter((l) => l.clientId === client.id).length
  const days = weekdayLabels(locale)
    .filter((d) => client.sendDays.includes(Number(d.value)))
    .map((d) => d.label)
    .join(', ')
  const pct = (f: number) => String(Math.round(f * 10000) / 100)

  const checkDomains = async () => {
    setChecking(true)
    const r = await checkDomainStatus(client.id)
    setChecking(false)
    if (!r.ok) {
      toast(fnErrorText(t, r.err))
      return
    }
    await reloadRemote()
    const list = r.data.domains
    const missing = list.filter((d) => !d.found).map((d) => d.domain)
    toast(t('out.dom.checked', { ok: list.filter((d) => d.status === 'verified').length, n: list.length }) + (missing.length ? ` ${t('out.dom.notFound', { list: missing.join(', ') })}` : ''))
  }

  return (
    <>
      <PageHead
        back
        title={client.name}
        fabs={
          <>
            {activeId !== client.id && !client.archived && (
              <button className="btn" onClick={() => setActiveClientId(client.id)}>
                {t('out.setActive')}
              </button>
            )}
            <button className="btn primary icon fab-main edit-only" onClick={() => setEditing(true)} aria-label={t('common.edit')}>
              <Pencil size={20} />
            </button>
          </>
        }
      >
        {activeId === client.id && <span className="chip primary">{t('out.activeChip')}</span>}
        {client.archived && <span className="chip">{t('out.archived')}</span>}
      </PageHead>

      <Section title={t('out.workspace')}>
        <div className="list card">
          {[
            { to: 'leads', icon: <Users size={20} />, title: t('out.leads'), sub: t('out.leadCount', { n: leadCount }) },
            { to: 'products', icon: <Package size={20} />, title: t('out.products'), sub: t('out.productCount', { n: products.filter((p) => p.clientId === client.id).length }) },
            { to: 'templates', icon: <FileText size={20} />, title: t('out.templates'), sub: t('out.templateCount', { n: templates.filter((x) => x.clientId === client.id).length }) },
            { to: 'campaigns', icon: <Megaphone size={20} />, title: t('out.campaigns'), sub: t('out.campaignCount', { n: campaigns.filter((x) => x.clientId === client.id).length }) },
            { to: 'suppressions', icon: <ShieldOff size={20} />, title: t('out.sup.title'), sub: t('out.sup.count', { n: suppressions.filter((x) => x.clientId === client.id).length }) },
          ].map((row) => (
            <Link key={row.to} className="list-item" to={`/outreach/clients/${client.id}/${row.to}`}>
              {row.icon}
              <div className="grow">
                <div className="title">{row.title}</div>
                <div className="sub">{row.sub}</div>
              </div>
              <ChevronRight size={18} className="muted" />
            </Link>
          ))}
        </div>
      </Section>

      <Section title={t('out.section.sender')}>
        <div className="card kv">
          <Row label={t('out.f.slug')} value={client.slug} />
          <Row label={t('out.f.companyName')} value={client.companyName} />
          <Row label={t('out.f.companyAddress')} value={client.companyAddress} />
          <Row label={t('out.f.website')} value={client.website} />
        </div>
        {footerProblems(client).length > 0 && (
          <div className="issue warn" style={{ marginTop: 8 }}>
            <AlertTriangle size={16} />
            <span>{t('out.footerMissing')}</span>
          </div>
        )}
      </Section>

      <Section title={t('out.section.rules')}>
        <div className="card kv">
          <Row label={t('out.f.sendDays')} value={t('out.window', { days, start: client.sendStart, end: client.sendEnd }) + ` (${client.timezone})`} />
          <Row label={t('out.f.spacing')} value={t('out.spacing', { min: client.spacingMinSec, max: client.spacingMaxSec })} />
          <Row label={t('out.f.recipientCap')} value={client.maxPerRecipientDomainPerDay === null ? t('out.f.noCap') : t('out.perDay', { n: client.maxPerRecipientDomainPerDay })} />
          <Row label={t('out.f.autoPause')} value={t('out.pauseAt', { b: pct(client.bouncePauseRate), c: pct(client.complaintPauseRate) })} />
          <Row label={t('out.f.allowRepeat')} value={client.allowRepeatContact ? t('out.repeatOn') : t('out.repeatOff')} />
          <Row label={t('out.f.trackClicks')} value={client.trackClicks ? t('out.trackOn') : t('out.trackOff')} />
        </div>
      </Section>

      <Section
        title={`${t('out.domains')} · ${t('out.capacity', { n: capacity })}`}
        action={
          <div className="row" style={{ gap: 6 }}>
            {remote && own.length > 0 && secret && (
              <button className="btn small ghost edit-only" onClick={checkDomains} disabled={checking}>
                <RefreshCw size={16} /> {t('out.dom.check')}
              </button>
            )}
            <button className="btn small edit-only" onClick={() => setDomainForm('new')}>
              <Plus size={16} /> {t('common.add')}
            </button>
          </div>
        }
      >
        <div className="list card">
          {own.length === 0 && <div className="empty">{t('out.noDomains')}</div>}
          {own.map((d) => (
            <div key={d.id} className="list-item" role="button" tabIndex={0} onClick={() => setDomainForm(d)} onKeyDown={(e) => e.key === 'Enter' && setDomainForm(d)}>
              <div className="grow">
                <div className="title">{d.domain}</div>
                <div className="sub">
                  {[d.fromName ? `${d.fromName} <${d.fromEmail}>` : d.fromEmail, d.replyTo && `↩ ${d.replyTo}`, d.receiveReplies && t('out.f.repliesTracked')].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div className="chips" style={{ flexWrap: 'nowrap' }}>
                {!isSubdomain(d.domain) && (
                  <span className="chip warn" title={t('out.dom.mainWarn')} aria-label={t('out.dom.mainWarn')}>
                    !
                  </span>
                )}
                <span className={`chip${d.providerStatus === 'verified' ? ' ok' : d.providerStatus === 'failed' ? ' danger' : ''}`}>{t(`out.status.${d.providerStatus}`)}</span>
                <span className={`chip${d.active ? ' primary' : ''}`}>{d.active ? t('out.perDay', { n: d.dailyLimit }) : t('out.inactive')}</span>
              </div>
              <ChevronRight size={18} className="muted" />
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('out.section.key')}>
        <KeyPanel clientId={client.id} hint={secret?.keyHint} />
      </Section>

      {remote && (
        <Section title={t('out.mem.title')}>
          <MembersPanel clientId={client.id} />
        </Section>
      )}

      {remote && (
        <Section title={t('out.wh.title')}>
          <WebhookPanel clientId={client.id} hint={webhookSecret?.keyHint} />
        </Section>
      )}

      {editing && <ClientForm client={client} onClose={() => setEditing(false)} />}
      {domainForm && <DomainForm clientId={client.id} domain={domainForm === 'new' ? undefined : domainForm} onClose={() => setDomainForm(null)} />}
    </>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="kv-row">
      <span className="muted">{label}</span>
      <span>{value || '—'}</span>
    </div>
  )
}

/** Write-only key entry: the stored key is never shown again, only its last 4 characters. */
function KeyPanel({ clientId, hint }: { clientId: string; hint?: string }) {
  const t = useT()
  const remote = useStoreStatus().mode === 'remote'
  const [value, setValue] = useState('')
  const [open, setOpen] = useState(!hint)
  const [busy, setBusy] = useState(false)
  const trimmed = value.trim()
  const invalid = trimmed !== '' && !RESEND_KEY_RE.test(trimmed)

  const save = async () => {
    setBusy(true)
    try {
      await setResendKey(clientId, trimmed)
      setValue('')
      setOpen(false)
      toast(t('out.key.saved'))
    } catch {
      toast(t('out.key.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card" style={{ padding: 14, display: 'grid', gap: 10 }}>
      <div className="row-gap">
        <span className={`chip${hint ? ' ok' : ' warn'}`}>{hint ? t('out.key.set', { hint }) : t('out.key.none')}</span>
        <span className="grow" />
        {hint && !open && (
          <>
            <button className="btn small edit-only" onClick={() => setOpen(true)}>
              {t('out.key.replace')}
            </button>
            <button
              className="btn small danger ghost edit-only"
              onClick={async () => {
                if (!confirm(t('common.confirmDelete'))) return
                try {
                  await removeResendKey(clientId)
                } catch {
                  return toast(t('out.key.removeFailed'))
                }
                setOpen(true)
                toast(t('out.key.removed'))
              }}
            >
              {t('out.key.remove')}
            </button>
          </>
        )}
      </div>
      {open && !remote && <span className="muted small">{t('out.key.signIn')}</span>}
      {open && remote && (
        <form
          className="row-gap edit-only"
          onSubmit={(e) => {
            e.preventDefault()
            if (trimmed && !invalid && !busy) void save()
          }}
        >
          <input
            className="input"
            style={{ flex: 1, minWidth: 200 }}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="re_…"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-label={t('out.section.key')}
          />
          <button className="btn primary" type="submit" disabled={!trimmed || invalid || busy}>
            {t('out.key.save')}
          </button>
          {invalid && <span className="error" style={{ width: '100%' }}>{t('out.key.invalid')}</span>}
        </form>
      )}
      {remote && <span className="muted" style={{ fontSize: '0.8rem' }}>{t('out.key.noteRemote')}</span>}
    </div>
  )
}
