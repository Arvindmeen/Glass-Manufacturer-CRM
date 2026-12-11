import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ChevronRight, Copy, Plus } from 'lucide-react'
import { useT } from '../i18n'
import { PageHead } from '../components/ui'
import { saveTemplate, useOutreach, blankTemplate } from './store'
import { checkTemplate } from './template'

/** /outreach/clients/:id/templates */
export function OutreachTemplatesPage() {
  const { id } = useParams()
  const t = useT()
  const navigate = useNavigate()
  const { clients, templates, products } = useOutreach()
  const client = clients.find((c) => c.id === id)
  if (!client) return <Navigate to="/outreach" replace />
  const list = templates
    .filter((tp) => tp.clientId === client.id)
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name))
  const base = `/outreach/clients/${client.id}/templates`

  return (
    <>
      <PageHead
        back
        title={`${t('out.templates')} · ${client.name}`}
        fabs={
          <button className="btn primary icon fab-main edit-only" onClick={() => navigate(`${base}/new`)} aria-label={t('out.tpl.new')}>
            <Plus size={22} />
          </button>
        }
      />
      <div className="list">
        {list.length === 0 && (
          <div className="empty row-gap">
            {t('out.tpl.none')}
            <button className="btn small primary edit-only" onClick={() => navigate(`${base}/new`)}>
              <Plus size={16} /> {t('out.tpl.new')}
            </button>
          </div>
        )}
        {list.map((tp) => {
          const check = checkTemplate(tp)
          const product = products.find((p) => p.id === tp.productId)
          const open = () => navigate(`${base}/${tp.id}`)
          return (
            <div key={tp.id} className="list-item" role="link" tabIndex={0} onClick={open} onKeyDown={(e) => e.key === 'Enter' && open()}>
              <div className="grow">
                <div className="title">{tp.name}</div>
                <div className="sub">{[tp.subject || '—', product?.name].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="chips" style={{ flexWrap: 'nowrap' }}>
                {tp.archived && <span className="chip">{t('out.archived')}</span>}
                {(check.unknown.length > 0 || check.emptySubject || check.emptyBody) && (
                  <span className="chip danger">
                    <AlertTriangle size={12} />
                  </span>
                )}
                <span className="chip hide-phone">{t('out.tpl.requiredCount', { n: check.required.length })}</span>
                <button
                  className="btn small ghost icon edit-only"
                  aria-label={t('out.tpl.duplicate')}
                  title={t('out.tpl.duplicate')}
                  onClick={(e) => {
                    e.stopPropagation()
                    const copy = saveTemplate({ ...blankTemplate(client.id, tp.productId), name: `${tp.name} (B)`, subject: tp.subject, body: tp.body })
                    navigate(`${base}/${copy.id}`)
                  }}
                >
                  <Copy size={16} />
                </button>
              </div>
              <ChevronRight size={18} className="muted" />
            </div>
          )
        })}
      </div>
    </>
  )
}
