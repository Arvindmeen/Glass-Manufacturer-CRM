import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BarChart3, ChevronRight, KeyRound, Plus } from 'lucide-react'
import { useT } from '../i18n'
import { matches } from '../lib/format'
import { Avatar, PageHead, SearchInput } from '../components/ui'
import { useSearchQuery } from '../components/uiHooks'
import { ClientForm } from './forms'
import { setActiveClientId, useActiveClientId, useOutreach } from './store'

/** /outreach: all clients (workspaces) with their sending capacity. */
export function OutreachPage() {
  const t = useT()
  const navigate = useNavigate()
  const { clients, domains, secrets, leads } = useOutreach()
  const activeId = useActiveClientId()
  const [q, setQ] = useSearchQuery()
  const [creating, setCreating] = useState(false)

  const list = clients
    .filter((c) => matches(q, c.name, c.slug, c.companyName))
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name))

  return (
    <>
      <PageHead
        title={t('nav.outreach')}
        fabs={
          <>
            <button className="btn" onClick={() => navigate('/outreach/dashboard')}>
              <BarChart3 size={18} /> {t('out.dash.open')}
            </button>
            <button className="btn primary icon fab-main" onClick={() => setCreating(true)} aria-label={t('out.newClient')}>
              <Plus size={22} />
            </button>
          </>
        }
      />
      <SearchInput value={q} onChange={setQ} placeholder={t('common.search')} />
      <div className="list">
        {list.length === 0 && clients.length > 0 && <div className="empty">{t('common.noMatches')}</div>}
        {clients.length === 0 && (
          <div className="empty row-gap">
            {t('out.noClients')}
            <button className="btn small primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> {t('out.newClient')}
            </button>
          </div>
        )}
        {list.map((c) => {
          const own = domains.filter((d) => d.clientId === c.id)
          const capacity = own.filter((d) => d.active).reduce((n, d) => n + d.dailyLimit, 0)
          const hasKey = secrets.some((s) => s.clientId === c.id && s.provider === 'resend')
          const open = () => navigate(`/outreach/clients/${c.id}`)
          return (
            <div key={c.id} className="list-item" role="link" tabIndex={0} onClick={open} onKeyDown={(e) => e.key === 'Enter' && open()}>
              <Avatar text={c.name} square />
              <div className="grow">
                <div className="title">{c.name}</div>
                <div className="sub">
                  {[c.slug, t('out.leadCount', { n: leads.filter((l) => l.clientId === c.id).length }), t('out.domainCount', { n: own.length }), t('out.capacity', { n: capacity })].join(' · ')}
                </div>
              </div>
              <div className="chips" style={{ flexWrap: 'nowrap' }}>
                {c.archived && <span className="chip">{t('out.archived')}</span>}
                {!hasKey && (
                  <span className="chip warn" title={t('out.key.none')}>
                    <KeyRound size={12} />
                  </span>
                )}
                {activeId === c.id ? (
                  <span className="chip primary">{t('out.activeChip')}</span>
                ) : (
                  !c.archived && (
                    <button
                      className="btn small ghost"
                      onClick={(e) => {
                        e.stopPropagation()
                        setActiveClientId(c.id)
                      }}
                    >
                      {t('out.setActive')}
                    </button>
                  )
                )}
              </div>
              <ChevronRight size={18} className="muted" />
            </div>
          )
        })}
      </div>
      {creating && (
        <ClientForm
          onClose={() => setCreating(false)}
          onSaved={(c) => {
            if (!activeId) setActiveClientId(c.id)
            navigate(`/outreach/clients/${c.id}`)
          }}
        />
      )}
    </>
  )
}
