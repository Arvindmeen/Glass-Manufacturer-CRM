import { useEffect, useState } from 'react'
import { useLocale, useT } from '../i18n'
import { Sheet } from '../components/ui'
import { loadLeadTimeline, type LeadTimelineEntry } from './backend/logs'
import { EVENT_TONE, eventLabel, fmtDateTime } from './campaignUtil'
import { useOutreach } from './store'

/** Everything that happened with one lead: every email to it, with deliveries, clicks and unsubscribes. */
export function LeadTimeline({ leadId, title, onClose }: { leadId: string; title: string; onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const { campaigns } = useOutreach()
  const [data, setData] = useState<{ count: number; entries: LeadTimelineEntry[] } | null | 'loading'>('loading')

  useEffect(() => {
    let live = true
    loadLeadTimeline(leadId)
      .then((d) => live && setData({ count: d.messages.length, entries: d.entries }))
      .catch(() => live && setData(null))
    return () => {
      live = false
    }
  }, [leadId])

  const campaignName = new Map(campaigns.map((c) => [c.id, c.name]))

  return (
    <Sheet title={`${t('out.lead.history')} · ${title}`} onClose={onClose}>
      {data === 'loading' && <div className="empty">{t('out.sync.loading')}</div>}
      {data === null && <div className="empty">{t('out.log.none')}</div>}
      {data && data !== 'loading' && data.count === 0 && <div className="empty">{t('out.lead.noHistory')}</div>}
      {data && data !== 'loading' && data.count > 0 && (
        <div className="stack" style={{ gap: 12 }}>
          <div className="muted small">{data.count === 1 ? t('out.lead.historyCountOne') : t('out.lead.historyCount', { n: data.count })}</div>
          <ol className="timeline">
            {data.entries.map((e, i) => (
              <li key={i} className={EVENT_TONE[e.type] ?? ''}>
                <div className="timeline-head">
                  <strong>{eventLabel(t, e.type)}</strong>
                  <span className="muted small">{fmtDateTime(e.at, locale, true)}</span>
                </div>
                <div className="small muted">
                  {e.campaignId ? campaignName.get(e.campaignId) ?? t('out.dash.deleted') : t('out.lead.testEmail')} · {e.subject}
                </div>
                {e.detail && e.type !== 'created' && <div className="small timeline-detail">{e.detail}</div>}
              </li>
            ))}
          </ol>
          <div className="muted small">{t('out.log.openNote')}</div>
        </div>
      )}
    </Sheet>
  )
}
