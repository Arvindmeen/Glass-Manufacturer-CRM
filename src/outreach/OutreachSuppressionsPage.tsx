import { useMemo, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { Download, Plus, Trash2 } from 'lucide-react'
import { useLocale, useT } from '../i18n'
import { formatDate, matches } from '../lib/format'
import { PageHead, SearchInput } from '../components/ui'
import { useSearchQuery } from '../components/uiHooks'
import { removeSuppression, useOutreach } from './store'
import { isDomainEntry } from './validate'
import { BlockListSheet } from './Blocking'

/** /outreach/clients/:id/suppressions: addresses and whole domains this client never emails again. */
export function OutreachSuppressionsPage() {
  const { id } = useParams()
  const t = useT()
  const locale = useLocale()
  const { clients, suppressions } = useOutreach()
  const [q, setQ] = useSearchQuery()
  const [adding, setAdding] = useState(false)
  const client = clients.find((c) => c.id === id)
  const list = useMemo(
    () => suppressions.filter((s) => s.clientId === id && matches(q, s.email, s.reason, s.note ?? '')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [suppressions, id, q],
  )
  if (!client) return <Navigate to="/outreach" replace />

  const exportCSV = () => {
    const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const csv = ['email,reason,note,created_at', ...list.map((s) => [s.email, s.reason, s.note ?? '', s.createdAt].map(cell).join(','))].join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `${client.slug}-suppressions.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  return (
    <>
      <PageHead
        back
        title={`${t('out.sup.title')} · ${client.name}`}
        fabs={
          <>
            <button className="btn" onClick={exportCSV} disabled={list.length === 0} aria-label={t('out.lead.export')}>
              <Download size={18} />
              <span className="hide-phone">{t('out.lead.export')}</span>
            </button>
            <button className="btn primary icon fab-main edit-only" onClick={() => setAdding(true)} aria-label={t('out.sup.add')}>
              <Plus size={22} />
            </button>
          </>
        }
      />
      <p className="muted small" style={{ marginTop: 0 }}>{t('out.sup.intro')}</p>
      <SearchInput value={q} onChange={setQ} placeholder={t('common.search')} />
      <div className="list" style={{ marginTop: 10 }}>
        {list.length === 0 && <div className="empty">{t('out.sup.none')}</div>}
        {list.slice(0, 500).map((s) => (
          <div key={s.email} className="list-item">
            <div className="grow">
              <div className="title">{s.email}</div>
              <div className="sub">{[formatDate(s.createdAt, locale), s.note].filter(Boolean).join(' · ')}</div>
            </div>
            {isDomainEntry(s.email) && <span className="chip">{t('out.sup.domain')}</span>}
            <span className={`chip ${s.reason === 'complaint' || s.reason === 'bounce' ? 'danger' : ''}`}>{t(`out.sup.reason.${s.reason}`)}</span>
            <button
              className="btn small ghost icon edit-only"
              aria-label={t('common.delete')}
              title={t('common.delete')}
              onClick={() => {
                if (!confirm(t('out.sup.confirmRemove', { email: s.email }))) return
                removeSuppression(client.id, s.email)
              }}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </div>
      {adding && <BlockListSheet clientId={client.id} onClose={() => setAdding(false)} />}
    </>
  )
}
