import { useMemo, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { Download, Plus, Trash2 } from 'lucide-react'
import { useLocale, useT } from '../i18n'
import { formatDate, matches } from '../lib/format'
import { PageHead, SearchInput, Sheet, toast, useSearchQuery } from '../components/ui'
import { addSuppressions, removeSuppression, useOutreach } from './store'
import { EMAIL_RE } from './validate'

/** /outreach/clients/:id/suppressions: addresses this client never emails again. */
export function OutreachSuppressionsPage() {
  const { id } = useParams()
  const t = useT()
  const locale = useLocale()
  const { clients, suppressions } = useOutreach()
  const [q, setQ] = useSearchQuery()
  const [adding, setAdding] = useState(false)
  const client = clients.find((c) => c.id === id)
  const list = useMemo(
    () => suppressions.filter((s) => s.clientId === id && matches(q, s.email, s.reason)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [suppressions, id, q],
  )
  if (!client) return <Navigate to="/outreach" replace />

  const exportCSV = () => {
    const csv = ['email,reason,created_at', ...list.map((s) => `${s.email},${s.reason},${s.createdAt}`)].join('\n')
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
            <button className="btn primary icon fab-main" onClick={() => setAdding(true)} aria-label={t('out.sup.add')}>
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
              <div className="sub">{formatDate(s.createdAt, locale)}</div>
            </div>
            <span className={`chip ${s.reason === 'complaint' || s.reason === 'bounce' ? 'danger' : ''}`}>{t(`out.sup.reason.${s.reason}`)}</span>
            <button
              className="btn small ghost icon"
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
      {adding && <AddSheet clientId={client.id} onClose={() => setAdding(false)} />}
    </>
  )
}

function AddSheet({ clientId, onClose }: { clientId: string; onClose: () => void }) {
  const t = useT()
  const [text, setText] = useState('')
  const emails = text.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean)
  const valid = emails.filter((e) => EMAIL_RE.test(e))
  const invalid = emails.length - valid.length
  return (
    <Sheet
      title={t('out.sup.add')}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={valid.length === 0}
          onClick={() => {
            const n = addSuppressions(clientId, valid)
            toast(t('out.sup.added', { n }))
            onClose()
          }}
        >
          {t('out.sup.addN', { n: valid.length })}
        </button>
      }
    >
      <div className="form">
        <textarea className="textarea mono" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('out.sup.addPh')} autoFocus />
        {invalid > 0 && <span className="small" style={{ color: 'var(--danger)' }}>{t('out.sup.invalid', { n: invalid })}</span>}
      </div>
    </Sheet>
  )
}
