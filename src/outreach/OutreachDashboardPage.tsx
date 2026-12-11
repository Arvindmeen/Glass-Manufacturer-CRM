import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Ban, ChevronRight, FlaskConical, RefreshCw } from 'lucide-react'
import { useLocale, useT } from '../i18n'
import { formatDate } from '../lib/format'
import { Field, PageHead, Section } from '../components/ui'
import { DatePicker, Select } from '../components/Dropdown'
import { reloadRemote, useOutreach, useStoreStatus } from './store'
import { errorText } from './errorText'
import { dayStartUtc, estimateFinish } from '../../supabase/functions/_shared/outreach/queue.ts'
import { campaignCounts, fmtDateTime, statusTone } from './campaignUtil'
import { loadStats, type ReplyRow, type StatsData } from './backend/logs'
import { BlockSheet } from './Blocking'
import { isBlocked } from '../../supabase/functions/_shared/outreach/queue.ts'
import { byVariant, linkStats, pct, perDay, rate, totals, type Totals } from './stats'
import { Stat } from './Stat'
import { useNow } from './useNow'

const REFRESH_MS = 3 * 60_000
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const localDay = (iso: string) => ymd(new Date(iso))
const dayStart = (day: string) => new Date(`${day}T00:00:00`)

/** /outreach/dashboard: progress of all campaigns and the results of a period. */
export function OutreachDashboardPage() {
  const t = useT()
  const locale = useLocale()
  const navigate = useNavigate()
  const db = useOutreach()
  const remote = useStoreStatus().mode === 'remote'
  const now = useNow()

  const [clientId, setClientId] = useState('')
  const [campaignId, setCampaignId] = useState('')
  const [from, setFrom] = useState(() => ymd(new Date(Date.now() - 30 * 86400_000)))
  const [to, setTo] = useState(() => ymd(new Date()))
  const [data, setData] = useState<StatsData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [updated, setUpdated] = useState<string | null>(null)
  // only the newest request may show its result (an older, slower one must not overwrite a new filter)
  const requestNo = useRef(0)

  const clients = useMemo(() => db.clients.filter((c) => !c.archived || c.id === clientId).sort((a, b) => a.name.localeCompare(b.name)), [db.clients, clientId])
  const campaignOptions = db.campaigns.filter((c) => (!clientId || c.clientId === clientId) && c.status !== 'draft').sort((a, b) => a.name.localeCompare(b.name))

  const refresh = useCallback(async () => {
    if (!remote) return
    const no = ++requestNo.current
    setLoading(true)
    try {
      const end = dayStart(to)
      end.setDate(end.getDate() + 1)
      const [d] = await Promise.all([
        loadStats({ clientId: clientId || undefined, campaignId: campaignId || undefined, from: dayStart(from).toISOString(), to: end.toISOString() }),
        reloadRemote(),
      ])
      if (no !== requestNo.current) return
      setData(d)
      setError('')
      setUpdated(new Date().toISOString())
    } catch (e) {
      if (no === requestNo.current) setError(errorText(t, e))
    } finally {
      if (no === requestNo.current) setLoading(false)
    }
  }, [remote, clientId, campaignId, from, to, t])

  useEffect(() => {
    // first load and every few minutes; reruns when a filter changes
    const first = setTimeout(() => void refresh(), 0)
    const iv = setInterval(() => void refresh(), REFRESH_MS)
    return () => {
      clearTimeout(first)
      clearInterval(iv)
    }
  }, [refresh])

  const clientName = new Map(db.clients.map((c) => [c.id, c.name]))
  // with all clients shown, campaigns and templates of different clients may share a name: add the client
  const withClient = (name: string, cid: string) => (clientId ? name : `${name} · ${clientName.get(cid) ?? ''}`)
  const templateName = new Map(db.templates.map((x) => [x.id, withClient(x.name, x.clientId)]))
  const campaignName = new Map(db.campaigns.map((c) => [c.id, withClient(c.name, c.clientId)]))

  /* ---------- overview from the store: progress and expected finish ---------- */
  const overview = db.campaigns
    .filter((c) => c.status !== 'draft' && c.status !== 'cancelled')
    .filter((c) => (!clientId || c.clientId === clientId) && (!campaignId || c.id === campaignId))
    .map((c) => {
      const client = db.clients.find((x) => x.id === c.clientId)
      const rs = db.recipients.filter((r) => r.campaignId === c.id)
      const n = campaignCounts(rs)
      const open = rs.filter((r) => r.status === 'queued' || r.status === 'sending').map((r) => r.email)
      const start = client ? dayStartUtc(client.timezone || 'Europe/Zurich', now).getTime() : 0
      const usedToday = db.recipients.filter((r) => r.domainId && c.domainIds.includes(r.domainId) && r.sentAt && (r.status === 'sent' || r.status === 'simulated') && new Date(r.sentAt).getTime() >= start).length
      const est = client && n.open > 0 ? estimateFinish(n.open, client, db.domains.filter((d) => c.domainIds.includes(d.id)), now, open, usedToday) : null
      return { c, n, est }
    })
    .sort((a, b) => ({ running: 0, paused: 1, completed: 2 })[a.c.status as 'running'] - ({ running: 0, paused: 1, completed: 2 })[b.c.status as 'running'] || b.c.createdAt.localeCompare(a.c.createdAt))

  /* ---------- results of the period ---------- */
  const msgs = useMemo(() => data?.messages ?? [], [data])
  const clicks = useMemo(() => data?.clicks ?? [], [data])
  const replies = data?.replies ?? []
  const [blockReply, setBlockReply] = useState<ReplyRow | null>(null)
  // already on the client's suppression list or the campaign's block list: shown instead of the button
  const isReplyBlocked = (r: ReplyRow) =>
    isBlocked(new Set(db.suppressions.filter((s) => s.clientId === r.clientId).map((s) => s.email)), r.fromEmail) ||
    (!!r.campaignId && isBlocked(new Set(db.campaignBlocks.filter((b) => b.campaignId === r.campaignId).map((b) => b.entry)), r.fromEmail))
  const leadName = new Map(db.leads.map((l) => [l.id, l.companyName]))
  const unsub = useMemo(() => data?.unsubscribed ?? new Set<string>(), [data])
  const all = useMemo(() => totals(msgs, clicks, unsub), [msgs, clicks, unsub])
  const variants = useMemo(() => byVariant(msgs, clicks, unsub), [msgs, clicks, unsub])
  const links = useMemo(() => linkStats(msgs, clicks), [msgs, clicks])
  const perCampaign = useMemo(() => {
    const ids = [...new Set(msgs.map((m) => m.campaignId ?? ''))]
    return ids.map((id) => ({ id, t: totals(msgs.filter((m) => (m.campaignId ?? '') === id), clicks, unsub) })).sort((a, b) => b.t.sent - a.t.sent)
  }, [msgs, clicks, unsub])
  const days = useMemo(() => perDay(msgs.filter((m) => m.status !== 'failed').map((m) => ({ at: m.sentAt ?? m.createdAt })), localDay), [msgs])
  const maxDay = Math.max(1, ...days.map((d) => d.n))

  const fmtDay = (day: string) => formatDate(day, locale, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <>
      <PageHead
        back
        title={t('out.dash.title')}
        fabs={
          remote && (
            <button className="btn icon" onClick={() => void refresh()} disabled={loading} aria-label={t('out.dash.refresh')} title={t('out.dash.refresh')}>
              <RefreshCw size={18} className={loading ? 'spin' : ''} />
            </button>
          )
        }
      />

      <div className="card dash-filters">
        <Field label={t('out.dash.client')} group>
          <Select
            label={t('out.dash.client')}
            value={clientId}
            onChange={(v) => {
              setClientId(v ?? '')
              setCampaignId('')
            }}
            options={[{ value: '', label: t('out.dash.allClients') }, ...clients.map((c) => ({ value: c.id, label: c.name }))]}
          />
        </Field>
        <Field label={t('out.dash.campaign')} group>
          <Select
            label={t('out.dash.campaign')}
            value={campaignId}
            onChange={(v) => setCampaignId(v ?? '')}
            options={[
              { value: '', label: t('out.dash.allCampaigns') },
              ...campaignOptions.map((c) => ({ value: c.id, label: c.name, sub: clientId ? undefined : clientName.get(c.clientId) })),
            ]}
          />
        </Field>
        <Field label={t('out.dash.from')} group>
          <DatePicker
            label={t('out.dash.from')}
            value={from}
            onChange={(v) => {
              if (!v) return
              setFrom(v)
              if (v > to) setTo(v)
            }}
          />
        </Field>
        <Field label={t('out.dash.to')} group>
          <DatePicker
            label={t('out.dash.to')}
            value={to}
            onChange={(v) => {
              if (!v) return
              setTo(v)
              if (v < from) setFrom(v)
            }}
          />
        </Field>
      </div>

      <Section title={t('out.dash.overview')}>
        <div className="list">
          {overview.length === 0 && <div className="empty">{t('out.dash.noCampaigns')}</div>}
          {overview.map(({ c, n, est }) => {
            const open = () => navigate(`/outreach/clients/${c.clientId}/campaigns/${c.id}`)
            const p = n.total ? Math.round((n.done / n.total) * 100) : 0
            return (
              <div key={c.id} className="list-item" role="link" tabIndex={0} onClick={open} onKeyDown={(e) => e.key === 'Enter' && open()}>
                <div className="grow stack" style={{ gap: 4 }}>
                  <div className="title">
                    {c.name} <span className="muted small">· {clientName.get(c.clientId)}</span>
                  </div>
                  <div className="camp-bar" aria-label={`${p}%`}>
                    <div style={{ width: `${p}%` }} />
                  </div>
                  <div className="sub">
                    {t(c.dryRun ? 'out.camp.progressDry' : 'out.camp.progress', { done: n.done, total: n.total })} · {p}%
                    {c.status === 'running' && est?.finish && <> · {t('out.camp.finish', { date: fmtDay(est.finish) })}</>}
                    {c.status === 'paused' && n.open > 0 && <> · {t('out.dash.pausedLeft', { n: n.open })}</>}
                  </div>
                </div>
                <div className="chips" style={{ flexWrap: 'nowrap' }}>
                  {c.dryRun && (
                    <span className="chip">
                      <FlaskConical size={12} /> {t('out.camp.dryRunShort')}
                    </span>
                  )}
                  <span className={`chip ${statusTone(c.status)}`}>{t(`out.camp.status.${c.status}`)}</span>
                </div>
                <ChevronRight size={18} className="muted" />
              </div>
            )
          })}
        </div>
      </Section>

      {!remote && <div className="card muted small" style={{ padding: 12 }}>{t('out.dash.localNote')}</div>}

      {remote && (
        <>
          <div className="muted small dash-updated">
            {error ? <span className="danger">{error}</span> : updated ? t('out.dash.updated', { time: fmtDateTime(updated, locale, true) }) : t('out.sync.loading')}
            {' · '}
            {t('out.dash.autoRefresh')}
          </div>

          <Section title={t('out.dash.results')}>
            <ResultTiles s={all} />
            {all.simulated > 0 && <div className="muted small" style={{ marginTop: 8 }}>{t('out.dash.simulatedNote', { n: all.simulated })}</div>}
            {days.length > 0 && (
              <div className="dash-days" aria-label={t('out.dash.perDay')}>
                {days.map((d) => (
                  <div key={d.day} className="dash-day" title={`${fmtDay(d.day)}: ${d.n}`}>
                    <div style={{ height: `${Math.max(4, (d.n / maxDay) * 100)}%` }} />
                  </div>
                ))}
              </div>
            )}
          </Section>

          {!campaignId && perCampaign.length > 0 && (
            <Section title={t('out.dash.byCampaign')}>
              <RateTable rows={perCampaign.map((r) => ({ key: r.id, name: campaignName.get(r.id) ?? t('out.dash.deleted'), s: r.t }))} />
            </Section>
          )}

          {variants.size > 0 && (
            <Section title={t('out.dash.byVariant')}>
              <RateTable rows={[...variants.entries()].map(([id, s]) => ({ key: id, name: templateName.get(id) ?? t('out.dash.deleted'), s }))} />
            </Section>
          )}

          <Section title={t('out.dash.replies')}>
            {replies.length === 0 ? (
              <div className="empty">{t('out.dash.noReplies')}</div>
            ) : (
              <div className="list">
                {replies.slice(0, 50).map((r) => (
                  <div key={r.id} className="list-item" style={{ cursor: 'default' }}>
                    <div className="grow">
                      <div className="title">
                        {(r.leadId && leadName.get(r.leadId)) || r.fromName || r.fromEmail}{' '}
                        <span className="muted small">· {fmtDateTime(r.receivedAt, locale, true)}</span>
                      </div>
                      <div className="sub">
                        {[r.fromEmail, r.campaignId ? campaignName.get(r.campaignId) : r.messageId ? '' : t('out.dash.unmatched'), r.subject].filter(Boolean).join(' · ')}
                      </div>
                      {r.snippet && <div className="small" style={{ marginTop: 4 }}>{r.snippet}</div>}
                      {r.forwardError && <div className="small warn">{t('out.dash.notForwarded', { reason: r.forwardError })}</div>}
                    </div>
                    <span className={`chip ${r.autoReply ? '' : 'primary'}`}>{r.autoReply ? t('out.dash.autoReply') : t('out.ev.replied')}</span>
                    {r.fromEmail && r.clientId && (isReplyBlocked(r) ? (
                      <span className="chip warn">{t('out.blk.onList')}</span>
                    ) : (
                      <button type="button" className="btn small" onClick={() => setBlockReply(r)} title={t('out.blk.sheetTitle', { email: r.fromEmail })}>
                        <Ban size={14} /> {t('out.blk.block')}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section title={t('out.dash.links')}>
            {links.length === 0 ? (
              <div className="empty">{t('out.dash.noClicks')}</div>
            ) : (
              <div className="table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>{t('out.dash.link')}</th>
                      <th className="num">{t('out.dash.clicksTotal')}</th>
                      <th className="num">{t('out.dash.clicksUnique')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {links.map((l) => (
                      <tr key={l.url}>
                        <td>
                          <div>{l.label}</div>
                          <div className="muted small dash-url">{l.url}</div>
                        </td>
                        <td className="num">{l.total}</td>
                        <td className="num">{l.unique}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
      {blockReply && (
        <BlockSheet
          clientId={blockReply.clientId}
          campaign={db.campaigns.find((c) => c.id === blockReply.campaignId) ?? null}
          email={blockReply.fromEmail}
          note={blockReply.snippet.slice(0, 120)}
          onClose={() => setBlockReply(null)}
        />
      )}
    </>
  )
}

function ResultTiles({ s }: { s: Totals }) {
  const t = useT()
  return (
    <div className="camp-stats">
      <Stat label={t('out.dash.sent')} value={s.sent} tone="primary" />
      <Stat label={`${t('out.ev.delivered')} · ${pct(rate(s.delivered, s))}`} value={s.delivered} tone="ok" />
      <Stat label={`${t('out.ev.bounced')} · ${pct(rate(s.bounced, s))}`} value={s.bounced} tone={s.bounced ? 'danger' : ''} />
      <Stat label={`${t('out.ev.complained')} · ${pct(rate(s.complained, s), 2)}`} value={s.complained} tone={s.complained ? 'danger' : ''} />
      <Stat label={`${t('out.ev.unsubscribed')} · ${pct(rate(s.unsubscribed, s))}`} value={s.unsubscribed} tone={s.unsubscribed ? 'warn' : ''} />
      <Stat label={`${t('out.dash.replied')} · ${pct(rate(s.replied, s))}`} value={s.replied} tone={s.replied ? 'primary' : ''} />
      <Stat label={`${t('out.dash.clickedEmails')} · ${pct(rate(s.clicked, s))}`} value={s.clicked} />
      <Stat label={t('out.dash.clicksTotal')} value={s.clicks} />
      <Stat label={`${t('out.ev.opened')} · ${pct(rate(s.opened, s))}`} value={s.opened} hint={t('out.log.openNote')} />
      {s.failed > 0 && <Stat label={t('out.camp.failed')} value={s.failed} tone="danger" />}
    </div>
  )
}

function RateTable({ rows }: { rows: { key: string; name: string; s: Totals }[] }) {
  const t = useT()
  return (
    <div className="table-wrap">
      {/* phones: each row becomes a card, every number with its own label (no sideways scrolling) */}
      <table className="dash-table rate-table">
        <thead>
          <tr>
            <th />
            <th className="num">{t('out.dash.sent')}</th>
            <th className="num">{t('out.ev.delivered')}</th>
            <th className="num">{t('out.ev.bounced')}</th>
            <th className="num">{t('out.dash.complaintsShort')}</th>
            <th className="num">{t('out.dash.unsubShort')}</th>
            <th className="num">{t('out.dash.replied')}</th>
            <th className="num">{t('out.dash.clickedEmails')}</th>
            <th className="num" title={t('out.log.openNote')}>
              {t('out.dash.opensShort')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, name, s }) => (
            <tr key={key}>
              <td className="rate-name">
                {name}
                {s.simulated > 0 && <span className="muted small"> · {t('out.dash.simulatedN', { n: s.simulated })}</span>}
              </td>
              <td className="num" data-label={t('out.dash.sent')}>{s.sent}</td>
              <td className="num" data-label={t('out.ev.delivered')}>{pct(rate(s.delivered, s))}</td>
              <td className="num" data-label={t('out.ev.bounced')}>{pct(rate(s.bounced, s))}</td>
              <td className="num" data-label={t('out.dash.complaintsShort')}>{pct(rate(s.complained, s), 2)}</td>
              <td className="num" data-label={t('out.dash.unsubShort')}>{pct(rate(s.unsubscribed, s))}</td>
              <td className="num" data-label={t('out.dash.replied')}>{pct(rate(s.replied, s))}</td>
              <td className="num" data-label={t('out.dash.clickedEmails')}>{pct(rate(s.clicked, s))}</td>
              <td className="num muted" data-label={t('out.dash.opensShort')}>{pct(rate(s.opened, s), 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
