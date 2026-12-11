import { useMemo, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { Download, MailX, Plus, Trash2, Upload } from 'lucide-react'
import { useT } from '../i18n'
import { matches } from '../lib/format'
import { PageHead, SearchInput } from '../components/ui'
import { useSearchQuery } from '../components/uiHooks'
import { Select } from '../components/Dropdown'
import type { Lead } from './types'
import { deleteLeads, useOutreach } from './store'
import { leadsToCSV } from './leadImport'
import { ImportSheet, LeadForm } from './leadForms'

const PAGE = 200

/** /outreach/clients/:id/leads: one client's leads with search, filters, import and export. */
/** Distinct non-empty values as sorted dropdown options. */
const opts = (values: string[]) => [...new Set(values.filter(Boolean))].sort().map((v) => ({ value: v, label: v }))

export function OutreachLeadsPage() {
  const { id } = useParams()
  const t = useT()
  const { clients, leads: allLeads } = useOutreach()
  const [q, setQ] = useSearchQuery()
  const [canton, setCanton] = useState<string>()
  const [source, setSource] = useState<string>()
  const [tag, setTag] = useState<string>()
  const [noEmail, setNoEmail] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [form, setForm] = useState<Lead | 'new' | null>(null)
  const [importing, setImporting] = useState(false)

  const client = clients.find((c) => c.id === id)
  const leads = useMemo(() => allLeads.filter((l) => l.clientId === id), [allLeads, id])
  const cantonOpts = useMemo(() => opts(leads.map((l) => l.canton)), [leads])
  const sourceOpts = useMemo(() => opts(leads.map((l) => l.source)), [leads])
  const tagOpts = useMemo(() => opts(leads.flatMap((l) => l.tags)), [leads])

  const list = useMemo(
    () =>
      leads
        .filter(
          (l) =>
            (!canton || l.canton === canton) &&
            (!source || l.source === source) &&
            (!tag || l.tags.includes(tag)) &&
            (!noEmail || !l.email) &&
            matches(q, l.companyName, l.email, l.contactName, l.purpose, l.uid, l.address, l.researchNote, l.source, l.legalForm, l.website, l.canton, ...l.tags, ...Object.values(l.custom)),
        )
        .sort((a, b) => a.companyName.localeCompare(b.companyName)),
    [leads, canton, source, tag, noEmail, q],
  )

  if (!client) return <Navigate to="/outreach" replace />

  const toggle = (lid: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(lid)) n.delete(lid)
      else n.add(lid)
      return n
    })
  const allShownSelected = list.length > 0 && list.every((l) => selected.has(l.id))

  const exportCSV = () => {
    const blob = new Blob([leadsToCSV(list)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${client.slug}-leads.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  return (
    <>
      <PageHead
        back
        title={`${t('out.leads')} · ${client.name}`}
        fabs={
          <>
            <button className="btn" onClick={exportCSV} disabled={list.length === 0} aria-label={t('out.lead.export')}>
              <Download size={18} />
              <span className="hide-phone">{t('out.lead.export')}</span>
            </button>
            <button className="btn edit-only" onClick={() => setImporting(true)}>
              <Upload size={18} /> {t('out.imp.title')}
            </button>
            <button className="btn primary icon fab-main edit-only" onClick={() => setForm('new')} aria-label={t('out.lead.new')}>
              <Plus size={22} />
            </button>
          </>
        }
      />
      <SearchInput value={q} onChange={setQ} placeholder={t('common.search')} />
      <div className="row-gap" style={{ margin: '10px 0' }}>
        {cantonOpts.length > 0 && <Select variant="compact" label={t('out.lead.canton')} placeholder={t('out.lead.canton')} value={canton} options={cantonOpts} onChange={setCanton} clearable />}
        {sourceOpts.length > 0 && <Select variant="compact" label={t('out.lead.source')} placeholder={t('out.lead.source')} value={source} options={sourceOpts} onChange={setSource} clearable />}
        {tagOpts.length > 0 && <Select variant="compact" label={t('out.lead.tags')} placeholder={t('out.lead.tags')} value={tag} options={tagOpts} onChange={setTag} clearable />}
        <button type="button" className={`toggle-chip${noEmail ? ' on' : ''}`} aria-pressed={noEmail} onClick={() => setNoEmail((v) => !v)}>
          <MailX size={14} /> {t('out.lead.noEmail')}
        </button>
        <span className="grow" />
        <span className="muted small">{t('out.lead.count', { n: list.length, total: leads.length })}</span>
      </div>

      {list.length > 0 && (
        <div className="row-gap edit-only" style={{ marginBottom: 8 }}>
          <label className="check-row" style={{ minHeight: 32 }}>
            <input
              type="checkbox"
              checked={allShownSelected}
              onChange={() => setSelected(allShownSelected ? new Set() : new Set(list.map((l) => l.id)))}
            />
            <span className="small">{t('out.lead.selectAll')}</span>
          </label>
          {selected.size > 0 && (
            <button
              className="btn small danger edit-only"
              onClick={() => {
                if (!confirm(t('out.lead.confirmDelete', { n: selected.size }))) return
                deleteLeads([...selected])
                setSelected(new Set())
              }}
            >
              <Trash2 size={16} /> {t('out.lead.deleteN', { n: selected.size })}
            </button>
          )}
        </div>
      )}

      <div className="list">
        {list.length === 0 && (
          <div className="empty row-gap">
            {leads.length === 0 ? t('out.lead.none') : t('common.none')}
            {leads.length === 0 && (
              <button className="btn small primary edit-only" onClick={() => setImporting(true)}>
                <Upload size={16} /> {t('out.imp.title')}
              </button>
            )}
          </div>
        )}
        {list.slice(0, limit).map((l) => {
          const customCount = Object.keys(l.custom).length
          return (
            <div key={l.id} className={`list-item${selected.has(l.id) ? ' selected' : ''}`} role="button" tabIndex={0} onClick={() => setForm(l)} onKeyDown={(e) => e.key === 'Enter' && setForm(l)}>
              <input
                type="checkbox"
                className="lead-check edit-only"
                checked={selected.has(l.id)}
                aria-label={l.companyName}
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggle(l.id)}
              />
              <div className="grow">
                <div className="title">{l.companyName}</div>
                <div className="sub">{[l.email || t('out.lead.noEmail'), l.contactName, [l.legalForm, l.canton].filter(Boolean).join(' · ')].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="chips" style={{ flexWrap: 'nowrap' }}>
                {!l.email && <span className="chip warn"><MailX size={12} /></span>}
                {customCount > 0 && <span className="chip" title={Object.keys(l.custom).join(', ')}>{t('out.fieldCount', { n: customCount })}</span>}
                {l.source && <span className="chip hide-phone">{l.source}</span>}
              </div>
            </div>
          )
        })}
        {list.length > limit && (
          <button className="btn block ghost" onClick={() => setLimit((n) => n + PAGE)}>
            {t('out.lead.more', { n: list.length - limit })}
          </button>
        )}
      </div>

      {form && <LeadForm clientId={client.id} lead={form === 'new' ? undefined : form} onClose={() => setForm(null)} />}
      {importing && <ImportSheet clientId={client.id} onClose={() => setImporting(false)} />}
    </>
  )
}
