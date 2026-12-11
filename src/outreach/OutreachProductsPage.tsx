import { useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { ChevronRight, Link2, Plus, X } from 'lucide-react'
import { useT } from '../i18n'
import { Avatar, Field, PageHead, Sheet } from '../components/ui'
import { useClosing } from '../components/uiHooks'
import type { Product, ProductLink } from './types'
import { blankProduct, deleteProduct, saveProduct, useOutreach } from './store'
import { customKey } from './leadImport'
import { normalizeWebsite } from './leadImport'

/** /outreach/clients/:id/products */
export function OutreachProductsPage() {
  const { id } = useParams()
  const t = useT()
  const { clients, products, templates } = useOutreach()
  const [form, setForm] = useState<Product | 'new' | null>(null)
  const client = clients.find((c) => c.id === id)
  if (!client) return <Navigate to="/outreach" replace />
  const list = products.filter((p) => p.clientId === client.id).sort((a, b) => a.name.localeCompare(b.name))

  return (
    <>
      <PageHead
        back
        title={`${t('out.products')} · ${client.name}`}
        fabs={
          <button className="btn primary icon fab-main edit-only" onClick={() => setForm('new')} aria-label={t('out.prod.new')}>
            <Plus size={22} />
          </button>
        }
      />
      <div className="list">
        {list.length === 0 && (
          <div className="empty row-gap">
            {t('out.prod.none')}
            <button className="btn small primary edit-only" onClick={() => setForm('new')}>
              <Plus size={16} /> {t('out.prod.new')}
            </button>
          </div>
        )}
        {list.map((p) => {
          const used = templates.filter((tp) => tp.productId === p.id).length
          return (
            <div key={p.id} className="list-item" role="button" tabIndex={0} onClick={() => setForm(p)} onKeyDown={(e) => e.key === 'Enter' && setForm(p)}>
              <Avatar text={p.name} square />
              <div className="grow">
                <div className="title">{p.name}</div>
                <div className="sub">{p.description || '—'}</div>
              </div>
              <div className="chips" style={{ flexWrap: 'nowrap' }}>
                <span className="chip">{t('out.prod.featureCount', { n: p.features.length })}</span>
                {p.links.length > 0 && (
                  <span className="chip">
                    <Link2 size={12} /> {p.links.length}
                  </span>
                )}
                {used > 0 && <span className="chip primary hide-phone">{t('out.prod.usedIn', { n: used })}</span>}
              </div>
              <ChevronRight size={18} className="muted" />
            </div>
          )
        })}
      </div>
      {form && <ProductForm clientId={client.id} product={form === 'new' ? undefined : form} onClose={() => setForm(null)} />}
    </>
  )
}

const URL_OK = /^https?:\/\/\S+\.\S+/i

export function ProductForm({ clientId, product, onClose, onSaved }: { clientId: string; product?: Product; onClose: () => void; onSaved?: (p: Product) => void }) {
  const t = useT()
  const [closing, close] = useClosing(onClose)
  const isNew = !product
  const [d, setD] = useState<Product>(product ?? blankProduct(clientId))
  const [features, setFeatures] = useState(d.features.join('\n'))
  const [links, setLinks] = useState<ProductLink[]>(d.links.length ? d.links : [{ label: '', url: '' }])
  const [submitted, setSubmitted] = useState(false)

  // a link typed without https:// gets it, like the website field
  const cleanLinks = links.map((l) => ({ label: l.label.trim(), url: normalizeWebsite(l.url) })).filter((l) => l.label || l.url)
  const badLink = cleanLinks.findIndex((l) => !URL_OK.test(l.url))
  const ok = !!d.name.trim() && badLink === -1

  return (
    <Sheet
      title={isNew ? t('out.prod.new') : d.name}
      onClose={close}
      closing={closing}
      wide
      footer={
        <>
          {!isNew && (
            <button
              className="btn danger ghost edit-only"
              type="button"
              onClick={() => {
                if (confirm(t('common.confirmDelete'))) {
                  deleteProduct(d.id)
                  onClose()
                }
              }}
            >
              {t('common.delete')}
            </button>
          )}
          <span className="grow" />
          <button className="btn" type="button" onClick={close}>
            {t('common.cancel')}
          </button>
          <button className="btn primary edit-only" type="submit" form="product-form" disabled={submitted && !ok}>
            {t('common.save')}
          </button>
        </>
      }
    >
      <form
        id="product-form"
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          setSubmitted(true)
          if (!ok) return
          const saved = saveProduct({
            ...d,
            description: d.description.trim(),
            features: features.split('\n').map((f) => f.replace(/^\s*[-•*]\s*/, '').trim()).filter(Boolean),
            links: cleanLinks,
          })
          onSaved?.(saved)
          close()
        }}
      >
        <Field label={t('out.prod.name')}>
          <input className="input" value={d.name} autoFocus={isNew} onChange={(e) => setD({ ...d, name: e.target.value })} />
          {submitted && !d.name.trim() && <span className="error">{t('out.err.required')}</span>}
        </Field>
        <Field label={t('out.prod.description')}>
          <textarea className="textarea" rows={2} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
        </Field>
        <Field label={t('out.prod.features')}>
          <textarea className="textarea" rows={4} value={features} placeholder={t('out.prod.featuresPh')} onChange={(e) => setFeatures(e.target.value)} />
        </Field>
        <Field label={t('out.prod.links')} group>
          <div className="stack" style={{ gap: 8 }}>
            {links.map((l, i) => (
              <div key={i} className="custom-row">
                <input className="input" value={l.label} placeholder={t('out.prod.linkLabel')} aria-label={t('out.prod.linkLabel')} onChange={(e) => setLinks((x) => x.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)))} />
                <input className="input" value={l.url} placeholder="https://…" inputMode="url" aria-label="URL" onChange={(e) => setLinks((x) => x.map((r, j) => (j === i ? { ...r, url: e.target.value } : r)))} />
                <button type="button" className="btn ghost icon" aria-label={t('common.delete')} onClick={() => setLinks((x) => x.filter((_, j) => j !== i))}>
                  <X size={16} />
                </button>
              </div>
            ))}
            <button type="button" className="btn small" style={{ justifySelf: 'start' }} onClick={() => setLinks((x) => [...x, { label: '', url: '' }])}>
              <Plus size={16} /> {t('out.prod.addLink')}
            </button>
            {submitted && badLink !== -1 && <span className="error">{t('out.prod.badUrl')}</span>}
            {cleanLinks.some((l) => customKey(l.label)) && (
              <span className="muted small">
                {cleanLinks
                  .filter((l) => customKey(l.label))
                  .map((l) => `{{product.link.${customKey(l.label)}}}`)
                  .join(' · ')}
              </span>
            )}
          </div>
        </Field>
      </form>
    </Sheet>
  )
}
