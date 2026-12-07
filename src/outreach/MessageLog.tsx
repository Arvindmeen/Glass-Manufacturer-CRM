import { useEffect, useState } from 'react'
import { useLocale, useT } from '../i18n'
import { Sheet } from '../components/ui'
import { loadMessageLog, type LogEntry, type MessageRow } from './backend/logs'
import { EVENT_TONE as TONE, eventLabel, fmtDateTime } from './campaignUtil'

/** Timeline of one email: created, handed to Resend, delivered/bounced/complained, opens, clicks, unsubscribe. */
export function MessageLog({ messageId, title, onClose }: { messageId: string; title: string; onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [data, setData] = useState<{ message: MessageRow; entries: LogEntry[] } | null | 'loading'>('loading')

  useEffect(() => {
    let live = true
    loadMessageLog(messageId)
      .then((d) => live && setData(d))
      .catch(() => live && setData(null))
    return () => {
      live = false
    }
  }, [messageId])

  return (
    <Sheet title={title} onClose={onClose}>
      {data === 'loading' && <div className="empty">{t('out.sync.loading')}</div>}
      {data === null && <div className="empty">{t('out.log.none')}</div>}
      {data && data !== 'loading' && (
        <div className="stack" style={{ gap: 12 }}>
          <div className="card kv" style={{ padding: 12 }}>
            <div><span className="muted">{t('out.tpl.to')}</span> {data.message.toEmail}</div>
            <div><span className="muted">{t('out.tpl.from')}</span> {data.message.fromEmail}</div>
            <div><span className="muted">{t('out.tpl.subject')}</span> {data.message.subject}</div>
            {data.message.openedAt && <div className="muted small">{t('out.log.openNote')}</div>}
          </div>
          <ol className="timeline">
            {data.entries.map((e, i) => (
              <li key={i} className={TONE[e.type] ?? ''}>
                <div className="timeline-head">
                  <strong>{eventLabel(t, e.type)}</strong>
                  <span className="muted small">{fmtDateTime(e.at, locale, true)}</span>
                </div>
                {e.detail && <div className="small timeline-detail">{e.detail}</div>}
              </li>
            ))}
          </ol>
        </div>
      )}
    </Sheet>
  )
}
