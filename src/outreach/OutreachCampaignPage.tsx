import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, Ban, CheckCircle2, FlaskConical, Pause, Play, RefreshCw, Square } from 'lucide-react'
import { useLocale, useT } from '../i18n'
import { formatDate } from '../lib/format'
import { Field, PageHead, Section } from '../components/ui'
import { toast } from '../components/uiHooks'
import { ToggleChips } from '../components/Dropdown'
import type { Campaign, Lead, OutreachClient, Recipient, RecipientStatus, SendingDomain, Template } from './types'
import { blankCampaign, deleteCampaign, reloadRemote, saveCampaign, setCampaignStatus, startCampaign, useOutreach, useStoreStatus } from './store'
import { errorText } from './errorText'
import { buildContext, checkTemplate, renderTemplate } from './template'
import { dayStartUtc, estimateFinish, planRecipients, recipientDomain, selectLeads, skipCode, type PlannedRecipient } from '../../supabase/functions/_shared/outreach/queue.ts'
import { footerProblems } from '../../supabase/functions/_shared/outreach/compose.ts'
import { campaignCounts, fmtDateTime, pauseText, skipText, statusTone } from './campaignUtil'
import { loadCampaignMessages, type MessageRow } from './backend/logs'
import { MessageLog } from './MessageLog'
import { Stat } from './Stat'
import { BlockSheet, CampaignBlocks } from './Blocking'
import { useNow } from './useNow'

const VARIANT = (i: number) => String.fromCharCode(65 + i) // A, B, C …
const SHOW = 300

/** /outreach/clients/:id/campaigns/:cid ("new" creates a draft on first save). */
export function OutreachCampaignPage() {
  const { id, cid } = useParams()
  const db = useOutreach()
  const client = db.clients.find((c) => c.id === id)
  const existing = db.campaigns.find((c) => c.id === cid && c.clientId === id)
  if (!client || (cid !== 'new' && !existing)) return <Navigate to={client ? `/outreach/clients/${client.id}/campaigns` : '/outreach'} replace />
  if (existing && existing.status !== 'draft') return <CampaignDetail key={existing.id} campaign={existing} client={client} />
  return <Builder key={cid} client={client} initial={existing} />
}

/* ---------- shared helpers ---------- */

/** Current time, refreshed every minute (keeps render pure). */
function Issue({ tone, children }: { tone: 'ok' | 'warn' | 'danger'; children: ReactNode }) {
  const Icon = tone === 'ok' ? CheckCircle2 : AlertTriangle
  return (
    <div className={`issue ${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <Icon size={16} />
      <span>{children}</span>
    </div>
  )
}

function usePlan(client: OutreachClient, c: Campaign, templates: Template[], domains: SendingDomain[]) {
  const db = useOutreach()
  return useMemo(() => {
    const leads = selectLeads(db.leads.filter((l) => l.clientId === client.id), c.leadFilter)
    const products = db.products.filter((p) => p.clientId === client.id)
    const domain = domains.find((d) => c.domainIds.includes(d.id)) ?? null
    const tpl = new Map(templates.map((x) => [x.id, x]))
    const suppressed = new Set(db.suppressions.filter((s) => s.clientId === client.id).map((s) => s.email))
    const blocked = new Set(db.campaignBlocks.filter((b) => b.campaignId === c.id).map((b) => b.entry))
    const contacted = new Set(
      db.recipients.filter((r) => r.clientId === client.id && r.campaignId !== c.id && (r.status === 'sent' || r.status === 'sending')).map((r) => r.email),
    )
    const missingFor = (lead: Lead, templateId: string) => {
      const x = tpl.get(templateId)
      if (!x) return ['template']
      const product = products.find((p) => p.id === x.productId) ?? null
      return renderTemplate(x, buildContext({ lead, product, client, domain })).missing
    }
    const plan = planRecipients({ leads, templateIds: c.templateIds.filter((t) => tpl.has(t)), suppressed, blocked, contacted, allowRepeat: client.allowRepeatContact, missingFor })
    return { leads, plan }
  }, [db, client, c.leadFilter, c.templateIds, c.domainIds, c.id, templates, domains])
}

/* ---------- builder (draft) ---------- */

function Builder({ client, initial }: { client: OutreachClient; initial?: Campaign }) {
  const t = useT()
  const locale = useLocale()
  const navigate = useNavigate()
  const db = useOutreach()
  const remote = useStoreStatus().mode === 'remote'
  const [d, setD] = useState<Campaign>(() => initial ?? blankCampaign(client.id))
  const [saved, setSaved] = useState<Campaign | undefined>(initial)
  const [showSkipped, setShowSkipped] = useState(false)
  const [showLeads, setShowLeads] = useState(false)
  const [starting, setStarting] = useState(false)
  const now = useNow()

  const templates = db.templates.filter((x) => x.clientId === client.id && (!x.archived || d.templateIds.includes(x.id)))
  const domains = db.domains.filter((x) => x.clientId === client.id)
  const allLeads = db.leads.filter((l) => l.clientId === client.id)
  const { plan } = usePlan(client, d, templates, domains)
  const selectedNoExclusions = useMemo(() => selectLeads(allLeads, { ...d.leadFilter, excludedLeadIds: [] }), [allLeads, d.leadFilter])

  const queued = plan.filter((p) => p.status === 'queued')
  const skipped = plan.filter((p) => p.status === 'skipped')
  const byReason = new Map<string, number>()
  for (const s of skipped) byReason.set(skipCode(s.skipReason), (byReason.get(skipCode(s.skipReason)) ?? 0) + 1)
  const chosenDomains = domains.filter((x) => d.domainIds.includes(x.id))
  const est = estimateFinish(queued.length, client, chosenDomains, now, queued.map((p) => p.email))
  const footer = footerProblems(client)
  const hasKey = db.secrets.some((s) => s.clientId === client.id && s.provider === 'resend')

  const opts = (values: string[]) => [...new Set(values.filter(Boolean))].sort().map((v) => ({ value: v, label: v }))
  const cantonOpts = opts(allLeads.map((l) => l.canton))
  const sourceOpts = opts(allLeads.map((l) => l.source))
  const tagOpts = opts(allLeads.flatMap((l) => l.tags))
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const setFilter = (patch: Partial<Campaign['leadFilter']>) => setD((x) => ({ ...x, leadFilter: { ...x.leadFilter, ...patch } }))

  const dirty = !saved || JSON.stringify({ ...saved, updatedAt: '' }) !== JSON.stringify({ ...d, updatedAt: '' })
  const blockers: string[] = []
  if (!d.name.trim()) blockers.push(t('out.camp.needName'))
  if (d.templateIds.length === 0) blockers.push(t('out.camp.needTemplate'))
  if (chosenDomains.filter((x) => x.active).length === 0) blockers.push(t('out.camp.needDomain'))
  if (queued.length === 0) blockers.push(t('out.camp.needRecipients'))
  if (footer.length) blockers.push(t('out.footerMissing'))
  if (!hasKey && !d.dryRun) blockers.push(t('out.fn.no_provider_key'))
  // real sends: Resend refuses every email from a domain it has not verified
  if (!d.dryRun && chosenDomains.some((x) => x.active) && !chosenDomains.some((x) => x.active && x.providerStatus === 'verified')) blockers.push(t('out.camp.needVerified'))
  // a template with unknown or broken placeholders would skip every recipient
  for (const tid of d.templateIds) {
    const tpl = templates.find((x) => x.id === tid)
    if (tpl && checkTemplate(tpl).unknown.length) blockers.push(t('out.camp.badTemplate', { name: tpl.name }))
  }
  if (!remote) blockers.push(t('out.camp.needSupabase'))

  const save = () => {
    if (!d.name.trim()) return
    const s = saveCampaign(d)
    setSaved(s)
    setD(s)
    toast(t('out.saved'))
    if (!initial) navigate(`/outreach/clients/${client.id}/campaigns/${s.id}`, { replace: true })
  }

  const start = async () => {
    if (blockers.length) return
    if (!confirm(d.dryRun ? t('out.camp.confirmDry', { n: queued.length }) : t('out.camp.confirmStart', { n: queued.length }))) return
    setStarting(true)
    try {
      await startCampaign(d, plan)
      toast(t('out.camp.started'))
      if (!initial) navigate(`/outreach/clients/${client.id}/campaigns/${d.id}`, { replace: true })
    } catch (e) {
      toast(errorText(t, e))
    } finally {
      setStarting(false)
    }
  }

  return (
    <>
      <PageHead
        back
        title={d.name || t('out.camp.new')}
        fabs={
          <>
            {initial && (
              <button
                className="btn danger ghost edit-only"
                onClick={() => {
                  if (!confirm(t('common.confirmDelete'))) return
                  deleteCampaign(initial.id)
                  navigate(`/outreach/clients/${client.id}/campaigns`, { replace: true })
                }}
              >
                {t('common.delete')}
              </button>
            )}
            <button className="btn edit-only" onClick={save} disabled={!d.name.trim() || !dirty}>
              {t('common.save')}
            </button>
            <button className="btn primary edit-only" onClick={start} disabled={blockers.length > 0 || starting}>
              {d.dryRun ? <FlaskConical size={16} /> : <Play size={16} />} {starting ? t('out.test.sending') : d.dryRun ? t('out.camp.startDry') : t('out.camp.start')}
            </button>
          </>
        }
      >
        <span className="chip">{t('out.camp.status.draft')}</span>
      </PageHead>

      <div className="tpl-grid">
        <div className="form">
          <Field label={t('out.camp.name')}>
            <input className="input" value={d.name} autoFocus={!initial} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder={t('out.camp.namePh')} />
          </Field>

          <Field label={t('out.camp.templates')} group>
            {templates.length === 0 ? (
              <span className="muted small">{t('out.tpl.none')}</span>
            ) : (
              <ToggleChips
                options={templates.map((x) => {
                  const i = d.templateIds.indexOf(x.id)
                  return { value: x.id, label: i >= 0 ? `${VARIANT(i)} · ${x.name}` : x.name }
                })}
                selected={d.templateIds}
                onToggle={(v) => setD({ ...d, templateIds: toggle(d.templateIds, v) })}
              />
            )}
          </Field>
          <span className="muted small">{t('out.camp.variantHint')}</span>

          <Field label={t('out.camp.domains')} group>
            {domains.length === 0 ? (
              <span className="muted small">{t('out.noDomains')}</span>
            ) : (
              <ToggleChips
                options={domains.map((x) => ({ value: x.id, label: `${x.fromEmail} · ${x.active ? t('out.perDay', { n: x.dailyLimit }) : t('out.inactive')}` }))}
                selected={d.domainIds}
                onToggle={(v) => setD({ ...d, domainIds: toggle(d.domainIds, v) })}
              />
            )}
          </Field>

          <div className="form-heading">{t('out.camp.leads')}</div>
          <input className="input" value={d.leadFilter.search} onChange={(e) => setFilter({ search: e.target.value })} placeholder={t('common.search')} />
          {cantonOpts.length > 0 && (
            <Field label={t('out.lead.canton')} group>
              <ToggleChips options={cantonOpts} selected={d.leadFilter.cantons} onToggle={(v) => setFilter({ cantons: toggle(d.leadFilter.cantons, v) })} />
            </Field>
          )}
          {sourceOpts.length > 1 && (
            <Field label={t('out.lead.source')} group>
              <ToggleChips options={sourceOpts} selected={d.leadFilter.sources} onToggle={(v) => setFilter({ sources: toggle(d.leadFilter.sources, v) })} />
            </Field>
          )}
          {tagOpts.length > 0 && (
            <Field label={t('out.lead.tags')} group>
              <ToggleChips options={tagOpts} selected={d.leadFilter.tags} onToggle={(v) => setFilter({ tags: toggle(d.leadFilter.tags, v) })} />
            </Field>
          )}
          <div className="row-gap">
            <span className="small">{t('out.camp.leadCount', { n: selectedNoExclusions.length - d.leadFilter.excludedLeadIds.filter((x) => selectedNoExclusions.some((l) => l.id === x)).length, total: allLeads.length })}</span>
            <button type="button" className="btn small ghost" onClick={() => setShowLeads((v) => !v)}>
              {showLeads ? t('common.hide') : t('out.camp.pickLeads')}
            </button>
          </div>
          {showLeads && (
            <div className="list card" style={{ maxHeight: 360, overflow: 'auto' }}>
              {selectedNoExclusions.slice(0, SHOW).map((l) => {
                const on = !d.leadFilter.excludedLeadIds.includes(l.id)
                return (
                  <label key={l.id} className="list-item lead-check">
                    <input type="checkbox" checked={on} onChange={() => setFilter({ excludedLeadIds: toggle(d.leadFilter.excludedLeadIds, l.id) })} />
                    <div className="grow">
                      <div className="title">{l.companyName}</div>
                      <div className="sub">{[l.email || t('out.lead.noEmail'), l.canton].filter(Boolean).join(' · ')}</div>
                    </div>
                  </label>
                )
              })}
              {selectedNoExclusions.length > SHOW && <div className="empty small">{t('out.camp.moreLeads', { n: selectedNoExclusions.length - SHOW })}</div>}
            </div>
          )}

          <label className="check-row">
            <input type="checkbox" checked={d.dryRun} onChange={(e) => setD({ ...d, dryRun: e.target.checked })} />
            <span>
              <FlaskConical size={14} /> {t('out.camp.dryRun')}
              <br />
              <span className="muted small">{t('out.camp.dryRunHint')}</span>
            </span>
          </label>

          <CampaignBlocks campaign={d} saved={!!saved && db.campaigns.some((x) => x.id === d.id)} />
        </div>

        <div className="tpl-preview">
          <Section title={t('out.camp.preview')}>
            <div className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
              <div className="camp-stats">
                <Stat label={t('out.camp.willSend')} value={queued.length} tone="primary" />
                <Stat label={t('out.camp.skipped')} value={skipped.length} tone={skipped.length ? 'warn' : ''} />
                <Stat label={t('out.camp.perDay')} value={est.perDay} />
                <Stat label={t('out.camp.days')} value={est.days} />
              </div>
              {est.finish && <div className="small">{t('out.camp.finish', { date: formatDate(est.finish, locale, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) })}</div>}
              {d.templateIds.length > 1 && (
                <div className="small">
                  {d.templateIds.map((tid, i) => (
                    <span key={tid} className="code-chip">
                      {VARIANT(i)}: {queued.filter((p) => p.templateId === tid).length}
                    </span>
                  ))}
                </div>
              )}
              {[...byReason].map(([code, n]) => (
                <div key={code} className="small muted">
                  {skipText(t, code).trim()}: {n}
                </div>
              ))}
              {skipped.length > 0 && (
                <button className="btn small ghost" style={{ justifySelf: 'start' }} onClick={() => setShowSkipped((v) => !v)}>
                  {showSkipped ? t('common.hide') : t('common.show')}
                </button>
              )}
              {showSkipped && <PlanList items={skipped} />}
              <div className="muted small">{t('out.camp.recheck')}</div>
            </div>
          </Section>
          {blockers.length > 0 && (
            <div className="stack" style={{ gap: 6 }}>
              {blockers.map((b) => (
                <Issue key={b} tone="warn">{b}</Issue>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  )
}

function PlanList({ items }: { items: PlannedRecipient[] }) {
  const t = useT()
  return (
    <div className="list" style={{ maxHeight: 300, overflow: 'auto' }}>
      {items.slice(0, SHOW).map((p) => (
        <div key={p.lead.id} className="list-item">
          <div className="grow">
            <div className="title">{p.lead.companyName}</div>
            <div className="sub">{[p.email, skipText(t, p.skipReason)].filter(Boolean).join(' · ')}</div>
          </div>
        </div>
      ))}
    </div>
  )
}

/* ---------- detail (started) ---------- */

const FILTERS: (RecipientStatus | 'all')[] = ['all', 'queued', 'sent', 'simulated', 'skipped', 'failed', 'cancelled']

function CampaignDetail({ campaign: c, client }: { campaign: Campaign; client: OutreachClient }) {
  const t = useT()
  const locale = useLocale()
  const navigate = useNavigate()
  const db = useOutreach()
  const [filter, setFilter] = useState<RecipientStatus | 'all'>('all')
  const [busy, setBusy] = useState(false)
  const now = useNow()

  const rs = useMemo(() => db.recipients.filter((r) => r.campaignId === c.id).sort((a, b) => a.position - b.position), [db.recipients, c.id])
  const n = campaignCounts(rs)
  const templates = new Map(db.templates.map((x) => [x.id, x]))
  const leads = new Map(db.leads.map((l) => [l.id, l]))
  const domains = db.domains.filter((x) => c.domainIds.includes(x.id))
  const openRs = rs.filter((r) => r.status === 'queued' || r.status === 'sending')
  // This client's emails sent today: they count against the per-recipient-domain cap of today.
  const sentToday = useMemo(() => {
    const start = dayStartUtc(client.timezone || 'Europe/Zurich', now).getTime()
    return db.recipients
      .filter((r) => r.clientId === client.id && r.sentAt && (r.status === 'sent' || r.status === 'simulated') && new Date(r.sentAt).getTime() >= start)
      .map((r) => r.email)
  }, [db.recipients, client, now])
  // Recipient domains that already got the client's daily maximum today: their leads wait for the next day.
  const cappedToday = useMemo(() => {
    const cap = client.maxPerRecipientDomainPerDay
    const out = new Set<string>()
    if (!cap || cap <= 0) return out
    const count = new Map<string, number>()
    for (const e of sentToday) count.set(recipientDomain(e), (count.get(recipientDomain(e)) ?? 0) + 1)
    for (const [d, k] of count) if (k >= cap) out.add(d)
    return out
  }, [sentToday, client])
  // only domains that still have open leads matter; today's sends there use up today's slots
  const openDomains = new Set(openRs.map((r) => recipientDomain(r.email)))
  // emails these sending domains already sent today (any campaign) use up part of today's limit
  const usedToday = useMemo(() => {
    const start = dayStartUtc(client.timezone || 'Europe/Zurich', now).getTime()
    const ids = new Set(c.domainIds)
    return db.recipients.filter((r) => r.domainId && ids.has(r.domainId) && r.sentAt && (r.status === 'sent' || r.status === 'simulated') && new Date(r.sentAt).getTime() >= start).length
  }, [db.recipients, c.domainIds, client, now])
  const est = estimateFinish(n.open, client, domains, now, [...openRs.map((r) => r.email), ...sentToday.filter((e) => openDomains.has(recipientDomain(e)))], usedToday)
  const pct = n.total ? Math.round((n.done / n.total) * 100) : 0
  const shown = rs.filter((r) => filter === 'all' || r.status === filter || (filter === 'queued' && r.status === 'sending'))

  const remote = useStoreStatus().mode === 'remote'
  const [messages, setMessages] = useState<Map<string, MessageRow>>(new Map())
  const [logFor, setLogFor] = useState<Recipient | null>(null)
  const [blockFor, setBlockFor] = useState<string | null>(null)

  // Live view: reload every minute while the queue works on it (delivery states every minute too).
  useEffect(() => {
    if (!remote) return
    const loadMsgs = () => void loadCampaignMessages(c.id).then(setMessages).catch(() => undefined)
    loadMsgs()
    const iv = setInterval(() => {
      if (c.status === 'running') void reloadRemote()
      loadMsgs()
    }, 60_000)
    return () => clearInterval(iv)
  }, [c.status, c.id, remote])

  const delivery = [...messages.values()].reduce(
    (a, m) => {
      if (m.status === 'delivered' || m.deliveredAt) a.delivered++
      if (m.status === 'bounced') a.bounced++
      if (m.status === 'complained') a.complained++
      if (m.openedAt) a.opened++
      if (m.repliedAt) a.replied++
      return a
    },
    { delivered: 0, bounced: 0, complained: 0, opened: 0, replied: 0 },
  )
  const handed = [...messages.values()].filter((m) => ['sent', 'delivered', 'bounced', 'complained'].includes(m.status)).length
  const rate = (x: number) => (handed ? `${((x / handed) * 100).toFixed(1)}%` : '—')

  const change = async (status: 'running' | 'paused' | 'cancelled') => {
    if (status === 'cancelled' && !confirm(t('out.camp.confirmCancel', { n: n.open }))) return
    setBusy(true)
    try {
      await setCampaignStatus(c.id, status)
    } catch (e) {
      toast(errorText(t, e))
    } finally {
      setBusy(false)
    }
  }

  const variantLabel = (tid: string | null) => {
    const i = tid ? c.templateIds.indexOf(tid) : -1
    return i >= 0 ? `${VARIANT(i)} · ${templates.get(tid!)?.name ?? '?'}` : '—'
  }

  return (
    <>
      <PageHead
        back
        title={c.name}
        fabs={
          <>
            {(c.status === 'completed' || c.status === 'cancelled') && (
              <button
                className="btn danger ghost edit-only"
                onClick={() => {
                  if (!confirm(t('common.confirmDelete'))) return
                  deleteCampaign(c.id)
                  navigate(`/outreach/clients/${client.id}/campaigns`, { replace: true })
                }}
              >
                {t('common.delete')}
              </button>
            )}
            <button className="btn ghost icon" onClick={() => void reloadRemote()} aria-label={t('out.sync.reload')} title={t('out.sync.reload')}>
              <RefreshCw size={16} />
            </button>
            {c.status === 'running' && (
              <button className="btn edit-only" onClick={() => change('paused')} disabled={busy}>
                <Pause size={16} /> {t('out.camp.pause')}
              </button>
            )}
            {c.status === 'paused' && (
              <button className="btn primary edit-only" onClick={() => change('running')} disabled={busy}>
                <Play size={16} /> {t('out.camp.resume')}
              </button>
            )}
            {(c.status === 'running' || c.status === 'paused') && (
              <button className="btn danger edit-only" onClick={() => change('cancelled')} disabled={busy}>
                <Square size={16} /> {t('out.camp.cancel')}
              </button>
            )}
          </>
        }
      >
        <span className={`chip ${statusTone(c.status)}`}>{t(`out.camp.status.${c.status}`)}</span>
        {c.dryRun && (
          <span className="chip">
            <FlaskConical size={12} /> {t('out.camp.dryRunShort')}
          </span>
        )}
      </PageHead>

      {c.status === 'paused' && <Issue tone="warn">{pauseText(t, c.pauseReason)}</Issue>}

      <Section title={t('out.camp.progressTitle')}>
        <div className="card" style={{ padding: 12, display: 'grid', gap: 10 }}>
          <div className="camp-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${pct}%` }} />
          </div>
          <div className="camp-stats">
            <Stat label={c.dryRun ? t('out.camp.simulated') : t('out.camp.sent')} value={n.done} tone="primary" />
            <Stat label={t('out.camp.queued')} value={n.open} />
            <Stat label={t('out.camp.skipped')} value={n.skipped} tone={n.skipped ? 'warn' : ''} />
            <Stat label={t('out.camp.failed')} value={n.failed} tone={n.failed ? 'danger' : ''} />
          </div>
          {n.open > 0 && c.status === 'running' && est.finish && (
            <div className="small">{t('out.camp.finish', { date: formatDate(est.finish, locale, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) })} · {t('out.camp.perDayN', { n: est.perDay })}</div>
          )}
          {c.templateIds.length > 1 && (
            <div className="small">
              {c.templateIds.map((tid, i) => (
                <span key={tid} className="code-chip">
                  {VARIANT(i)}: {rs.filter((r) => r.templateId === tid && (r.status === 'sent' || r.status === 'simulated')).length} / {rs.filter((r) => r.templateId === tid && r.status !== 'skipped').length}
                </span>
              ))}
            </div>
          )}
          {handed > 0 && (
            <div className="camp-stats">
              <Stat label={t('out.ev.delivered')} value={`${delivery.delivered}`} tone="ok" />
              <Stat label={`${t('out.ev.bounced')} · ${rate(delivery.bounced)}`} value={delivery.bounced} tone={delivery.bounced ? 'danger' : ''} />
              <Stat label={`${t('out.ev.complained')} · ${rate(delivery.complained)}`} value={delivery.complained} tone={delivery.complained ? 'danger' : ''} />
              <Stat label={`${t('out.ev.replied')} · ${rate(delivery.replied)}`} value={delivery.replied} tone={delivery.replied ? 'primary' : ''} />
              <Stat label={t('out.log.opensIndicator')} value={delivery.opened} />
            </div>
          )}
          <div className="muted small">
            {[c.startedAt && t('out.camp.startedAt', { date: fmtDateTime(c.startedAt, locale) }), c.completedAt && t('out.camp.endedAt', { date: fmtDateTime(c.completedAt, locale) })].filter(Boolean).join(' · ')}
          </div>
        </div>
      </Section>

      <CampaignBlocks campaign={c} saved />

      <Section title={t('out.camp.recipients')}>
        <div className="chips" style={{ marginBottom: 8 }}>
          {FILTERS.map((f) => {
            const count = f === 'all' ? rs.length : f === 'queued' ? n.open : n[f]
            if (f !== 'all' && count === 0) return null
            return (
              <button key={f} type="button" className={`toggle-chip${filter === f ? ' on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {t(`out.rstatus.${f}`)} · {count}
              </button>
            )
          })}
        </div>
        <div className="list card">
          {shown.length === 0 && <div className="empty">—</div>}
          {shown.slice(0, SHOW).map((r: Recipient) => {
            const lead = r.leadId ? leads.get(r.leadId) : undefined
            const detail = r.status === 'skipped' ? skipText(t, r.skipReason) : r.status === 'queued' && cappedToday.has(recipientDomain(r.email)) ? t('out.camp.waitDomainCap') : r.lastError || (r.sentAt ? fmtDateTime(r.sentAt, locale, true) : '')
            return (
              <div
                key={r.id}
                className="list-item"
                role={r.messageId && remote ? 'button' : undefined}
                tabIndex={r.messageId && remote ? 0 : undefined}
                onClick={() => r.messageId && remote && setLogFor(r)}
                onKeyDown={(e) => e.key === 'Enter' && r.messageId && remote && setLogFor(r)}
              >
                <div className="grow">
                  <div className="title">{lead?.companyName ?? r.email}</div>
                  <div className="sub">{[r.email, variantLabel(r.templateId), detail].filter(Boolean).join(' · ')}</div>
                </div>
                {(() => {
                  const m = messages.get(r.id)
                  if (m?.repliedAt) return <span className="chip primary">{t('out.ev.replied')}</span>
                  if (!m || !['delivered', 'bounced', 'complained'].includes(m.status)) return null
                  return <span className={`chip ${m.status === 'delivered' ? 'ok' : 'danger'}`}>{t(`out.ev.${m.status as 'delivered' | 'bounced' | 'complained'}`)}</span>
                })()}
                <span className={`chip ${r.status === 'sent' || r.status === 'simulated' ? 'ok' : r.status === 'failed' ? 'danger' : r.status === 'skipped' ? 'warn' : ''}`}>{t(`out.rstatus.${r.status}`)}</span>
                <button
                  type="button"
                  className="btn small ghost icon edit-only"
                  aria-label={t('out.blk.sheetTitle', { email: r.email })}
                  title={t('out.blk.sheetTitle', { email: r.email })}
                  onClick={(e) => {
                    e.stopPropagation()
                    setBlockFor(r.email)
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  <Ban size={16} />
                </button>
              </div>
            )
          })}
          {shown.length > SHOW && <div className="empty small">{t('out.camp.moreLeads', { n: shown.length - SHOW })}</div>}
        </div>
      </Section>
      {logFor?.messageId && <MessageLog messageId={logFor.messageId} title={logFor.email} onClose={() => setLogFor(null)} />}
      {blockFor && <BlockSheet clientId={client.id} campaign={c} email={blockFor} onClose={() => setBlockFor(null)} />}
    </>
  )
}
