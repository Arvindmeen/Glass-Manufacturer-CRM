import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { ChevronRight, FlaskConical, Plus } from 'lucide-react'
import { useT } from '../i18n'
import { PageHead } from '../components/ui'
import { useOutreach } from './store'
import { campaignCounts, statusTone } from './campaignUtil'

/** /outreach/clients/:id/campaigns */
export function OutreachCampaignsPage() {
  const { id } = useParams()
  const t = useT()
  const navigate = useNavigate()
  const { clients, campaigns, recipients } = useOutreach()
  const client = clients.find((c) => c.id === id)
  if (!client) return <Navigate to="/outreach" replace />
  const base = `/outreach/clients/${client.id}/campaigns`
  const order = { running: 0, paused: 1, draft: 2, completed: 3, cancelled: 4 }
  const list = campaigns
    .filter((c) => c.clientId === client.id)
    .sort((a, b) => order[a.status] - order[b.status] || b.createdAt.localeCompare(a.createdAt))

  return (
    <>
      <PageHead
        back
        title={`${t('out.campaigns')} · ${client.name}`}
        fabs={
          <button className="btn primary icon fab-main edit-only" onClick={() => navigate(`${base}/new`)} aria-label={t('out.camp.new')}>
            <Plus size={22} />
          </button>
        }
      />
      <div className="list">
        {list.length === 0 && (
          <div className="empty row-gap">
            {t('out.camp.none')}
            <button className="btn small primary edit-only" onClick={() => navigate(`${base}/new`)}>
              <Plus size={16} /> {t('out.camp.new')}
            </button>
          </div>
        )}
        {list.map((c) => {
          const n = campaignCounts(recipients.filter((r) => r.campaignId === c.id))
          const open = () => navigate(`${base}/${c.id}`)
          return (
            <div key={c.id} className="list-item" role="link" tabIndex={0} onClick={open} onKeyDown={(e) => e.key === 'Enter' && open()}>
              <div className="grow">
                <div className="title">{c.name}</div>
                <div className="sub">
                  {c.status === 'draft' ? t('out.camp.variants', { n: c.templateIds.length }) : t(c.dryRun ? 'out.camp.progressDry' : 'out.camp.progress', { done: n.done, total: n.total })}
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
    </>
  )
}
