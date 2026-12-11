import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Wand2 } from 'lucide-react'
import { useT, type TKey } from '../i18n'
import { useSettings } from '../store/settings'
import { Field, PageHead, Section } from '../components/ui'
import { toast } from '../components/uiHooks'
import { Select } from '../components/Dropdown'
import type { Template } from './types'
import { blankTemplate, deleteTemplate, saveTemplate, useOutreach } from './store'
import { buildContext, checkTemplate, leadsMissing, PLACEHOLDER_PATHS, renderTemplate, type Block, type Inline } from './template'
import { customKey } from './leadImport'
import { TestSend } from './TestSend'
import { footerProblems } from '../../supabase/functions/_shared/outreach/compose.ts'

const EXAMPLE: Record<'de' | 'en', { name: string; subject: string; body: string }> = {
  de: {
    name: 'simap-Gewinner',
    subject: 'Ihr simap-Zuschlag: {{lead.custom.tender_title}}',
    body: `Sehr geehrte {{contact.name|Damen und Herren}}

Sie haben den simap-Zuschlag «{{lead.custom.tender_title}}» erhalten – herzliche Gratulation!

Wir haben mit {{product.name}} ein System gebaut, das {{product.description|Ihnen Arbeit abnimmt}}:
{{product.features}}

[Demo ansehen]({{product.url}})

Freundliche Grüsse
{{sender.name|}}
{{client.company}}`,
  },
  en: {
    name: 'simap winners',
    subject: 'Your simap award: {{lead.custom.tender_title}}',
    body: `Dear {{contact.name|Sir or Madam}}

Congratulations on winning the simap tender "{{lead.custom.tender_title}}"!

With {{product.name}} we have built a system that {{product.description|saves you time}}:
{{product.features}}

[Watch the demo]({{product.url}})

Kind regards
{{sender.name|}}
{{client.company}}`,
  },
}

/** /outreach/clients/:id/templates/:tid ("new" creates one on first save). */
export function OutreachTemplateEditor() {
  const { id, tid } = useParams()
  const db = useOutreach()
  const client = db.clients.find((c) => c.id === id)
  const existing = db.templates.find((x) => x.id === tid && x.clientId === id)
  if (!client || (tid !== 'new' && !existing)) return <Navigate to={client ? `/outreach/clients/${client.id}/templates` : '/outreach'} replace />
  // Remount when switching templates so the draft resets.
  return <Editor key={tid} clientId={client.id} initial={existing} />
}

function Editor({ clientId, initial }: { clientId: string; initial?: Template }) {
  const t = useT()
  const { lang } = useSettings()
  const navigate = useNavigate()
  const db = useOutreach()
  const client = db.clients.find((c) => c.id === clientId)!
  const products = db.products.filter((p) => p.clientId === clientId)
  const leads = useMemo(() => db.leads.filter((l) => l.clientId === clientId).sort((a, b) => a.companyName.localeCompare(b.companyName)), [db.leads, clientId])
  const domain = db.domains.find((d) => d.clientId === clientId && d.active) ?? db.domains.find((d) => d.clientId === clientId)

  const [d, setD] = useState<Template>(() => initial ?? blankTemplate(clientId, products.length === 1 ? (products[0]?.id ?? null) : null))
  const [saved, setSaved] = useState<Template | undefined>(initial)
  const [leadId, setLeadId] = useState<string | undefined>(leads[0]?.id)
  const [showSkipped, setShowSkipped] = useState(false)
  const subjectRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const lastField = useRef<'subject' | 'body'>('body')

  const dirty = !saved || saved.name !== d.name || saved.subject !== d.subject || saved.body !== d.body || saved.productId !== d.productId
  const product = products.find((p) => p.id === d.productId) ?? null
  const check = checkTemplate(d)
  const lead = leads.find((l) => l.id === leadId) ?? leads[0] ?? null
  const ctx = buildContext({ lead, product, client, domain })
  const preview = renderTemplate(d, ctx)
  const coverage = leadsMissing(d, leads, { product, client, domain })
  const skipped = coverage.filter((c) => c.missing.length > 0)
  const canSave = !!d.name.trim()

  const customKeys = useMemo(() => [...new Set(leads.flatMap((l) => Object.keys(l.custom)))].sort(), [leads])
  const linkKeys = product ? [...new Set(product.links.map((l) => customKey(l.label)).filter(Boolean))] : []
  const groups: { label: TKey; paths: string[] }[] = [
    { label: 'out.tpl.grpLead', paths: PLACEHOLDER_PATHS.filter((p) => /^(company|contact|lead)\./.test(p)) },
    { label: 'out.tpl.grpCustom', paths: customKeys.map((k) => `lead.custom.${k}`) },
    { label: 'out.tpl.grpProduct', paths: [...PLACEHOLDER_PATHS.filter((p) => p.startsWith('product.')), ...linkKeys.map((k) => `product.link.${k}`)] },
    { label: 'out.tpl.grpSender', paths: PLACEHOLDER_PATHS.filter((p) => /^(client|sender)\./.test(p)) },
  ]

  const insert = (path: string) => {
    const token = path === 'contact.name' ? `{{${path}|${lang === 'de' ? 'Damen und Herren' : 'Sir or Madam'}}}` : `{{${path}}}`
    const field = lastField.current
    const el = field === 'subject' ? subjectRef.current : bodyRef.current
    const value = field === 'subject' ? d.subject : d.body
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    const next = value.slice(0, start) + token + value.slice(end)
    setD((x) => ({ ...x, [field]: next }))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + token.length, start + token.length)
    })
  }

  const save = () => {
    if (!canSave) return
    const s = saveTemplate(d)
    setSaved(s)
    setD(s)
    toast(t('out.saved'))
    if (!initial) navigate(`/outreach/clients/${clientId}/templates/${s.id}`, { replace: true })
  }

  return (
    <>
      <PageHead
        back
        title={d.name || t('out.tpl.new')}
        fabs={
          <>
            {initial && (
              <button
                className="btn danger ghost edit-only"
                onClick={() => {
                  if (!confirm(t('common.confirmDelete'))) return
                  deleteTemplate(initial.id)
                  navigate(`/outreach/clients/${clientId}/templates`, { replace: true })
                }}
              >
                {t('common.delete')}
              </button>
            )}
            <button className="btn primary edit-only" onClick={save} disabled={!canSave || !dirty}>
              {t('common.save')}
            </button>
          </>
        }
      >
        {dirty && saved && <span className="chip warn">{t('out.tpl.unsaved')}</span>}
      </PageHead>

      <div className="tpl-grid">
        <div className="form">
          <div className="row">
            <Field label={t('out.tpl.name')}>
              <input className="input" value={d.name} autoFocus={!initial} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder={t('out.tpl.namePh')} />
            </Field>
            <Field label={t('out.tpl.product')} group>
              <Select
                label={t('out.tpl.product')}
                placeholder={products.length ? t('out.tpl.noProduct') : t('out.prod.none')}
                value={d.productId ?? undefined}
                options={products.map((p) => ({ value: p.id, label: p.name }))}
                onChange={(v) => setD({ ...d, productId: v ?? null })}
                clearable
              />
            </Field>
          </div>
          <Field label={t('out.tpl.subject')}>
            <input ref={subjectRef} className="input" value={d.subject} onFocus={() => (lastField.current = 'subject')} onChange={(e) => setD({ ...d, subject: e.target.value })} />
          </Field>
          <Field label={t('out.tpl.body')}>
            <textarea
              ref={bodyRef}
              className="textarea mono tpl-body"
              rows={16}
              value={d.body}
              onFocus={() => (lastField.current = 'body')}
              onChange={(e) => setD({ ...d, body: e.target.value })}
            />
          </Field>
          {!d.body.trim() && !d.subject.trim() && (
            <button
              type="button"
              className="btn small edit-only"
              style={{ justifySelf: 'start' }}
              onClick={() => {
                const ex = EXAMPLE[lang]
                setD((x) => ({ ...x, name: x.name || ex.name, subject: ex.subject, body: ex.body }))
              }}
            >
              <Wand2 size={16} /> {t('out.tpl.example')}
            </button>
          )}
          <span className="muted small">{t('out.tpl.syntax')}</span>

          <div className="stack" style={{ gap: 8 }}>
            {groups
              .filter((g) => g.paths.length)
              .map((g) => (
                <div key={g.label}>
                  <div className="muted small" style={{ marginBottom: 4 }}>{t(g.label)}</div>
                  <div className="chips">
                    {g.paths.map((p) => (
                      <button key={p} type="button" className="toggle-chip mono-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(p)}>
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
          </div>

          <div className="card" style={{ padding: 12, display: 'grid', gap: 6 }}>
            {check.unknown.length > 0 && (
              <Issue tone="danger">{t('out.tpl.unknown', { list: check.unknown.map((p) => (p.includes('{') || p.includes('}') ? p : `{{${p}}}`)).join(', ') })}</Issue>
            )}
            {check.emptySubject && <Issue tone="warn">{t('out.tpl.emptySubject')}</Issue>}
            {check.emptyBody && <Issue tone="warn">{t('out.tpl.emptyBody')}</Issue>}
            <div className="small">
              <span className="muted">{t('out.tpl.required')}: </span>
              {check.required.length ? check.required.map((p) => <code key={p} className="code-chip">{p}</code>) : <span className="muted">—</span>}
            </div>
          </div>
        </div>

        <div className="tpl-preview">
          <Section
            title={t('out.tpl.preview')}
            action={
              leads.length > 0 ? (
                <Select variant="compact" label={t('out.tpl.previewLead')} value={lead?.id} options={leads.map((l) => ({ value: l.id, label: l.companyName, sub: l.email }))} onChange={(v) => v && setLeadId(v)} searchable />
              ) : undefined
            }
          >
            {!lead && <div className="card empty">{t('out.tpl.noLeads')}</div>}
            {footerProblems(client).length > 0 && <Issue tone="danger">{t('out.footerMissing')}</Issue>}
            {lead && preview.missing.length > 0 && (
              <Issue tone="danger">{t('out.tpl.wouldSkip', { list: preview.missing.join(', ') })}</Issue>
            )}
            <div className="card mail-preview">
              <div className="mail-head">
                <div><span className="muted">{t('out.tpl.from')}</span> {domain ? `${domain.fromName ? `${domain.fromName} ` : ''}<${domain.fromEmail}>` : <span className="chip warn">{t('out.noDomains')}</span>}</div>
                {domain?.replyTo && <div><span className="muted">{t('out.f.replyTo')}</span> {domain.replyTo}</div>}
                <div><span className="muted">{t('out.tpl.to')}</span> {lead?.email || <span className="chip warn">{t('out.lead.noEmail')}</span>}</div>
                <div className="mail-subject">{preview.subject || <span className="muted">{t('out.tpl.subject')}</span>}</div>
              </div>
              <div className="mail-body">
                <Blocks blocks={preview.blocks} />
                <div className="mail-footer">
                  {[client.companyName || client.name, client.companyAddress.replace(/\n/g, ', ')].filter(Boolean).join(' · ')}
                  <br />
                  <span className="mail-unsub">{t('out.tpl.unsubscribe')}</span>
                </div>
              </div>
            </div>
            {preview.links.length > 0 && (
              <div className="small" style={{ marginTop: 8 }}>
                <span className="muted">{t('out.tpl.links', { n: preview.links.length })}: </span>
                {preview.links.map((l, i) => (
                  <code key={i} className="code-chip">{l.url}</code>
                ))}
              </div>
            )}
            <TestSend footerOk={footerProblems(client).length === 0} clientId={clientId} templateId={saved?.id} dirty={dirty} domains={db.domains.filter((x) => x.clientId === clientId)} lead={lead} />
          </Section>

          {leads.length > 0 && (
            <Section title={t('out.tpl.coverage')}>
              <div className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
                {skipped.length === 0 ? (
                  <Issue tone="ok">{t('out.tpl.allReady', { n: leads.length })}</Issue>
                ) : (
                  <>
                    <Issue tone="warn">{t('out.tpl.someSkipped', { ok: leads.length - skipped.length, total: leads.length, n: skipped.length })}</Issue>
                    <button className="btn small ghost" style={{ justifySelf: 'start' }} onClick={() => setShowSkipped((v) => !v)}>
                      {showSkipped ? t('common.hide') : t('common.show')}
                    </button>
                    {showSkipped && (
                      <div className="list">
                        {skipped.slice(0, 100).map(({ lead: l, missing }) => (
                          <button key={l.id} className="list-item" style={{ textAlign: 'left' }} onClick={() => setLeadId(l.id)}>
                            <div className="grow">
                              <div className="title">{l.companyName}</div>
                              <div className="sub">{missing.join(', ')}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </Section>
          )}
        </div>
      </div>
    </>
  )
}

function Issue({ tone, children }: { tone: 'ok' | 'warn' | 'danger'; children: ReactNode }) {
  const Icon = tone === 'ok' ? CheckCircle2 : AlertTriangle
  return (
    <div className={`issue ${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <Icon size={16} />
      <span>{children}</span>
    </div>
  )
}

function InlineParts({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) =>
        'text' in p ? (
          <span key={i}>{p.text}</span>
        ) : (
          <a key={i} href={p.url} target="_blank" rel="noopener noreferrer">
            {p.label}
          </a>
        ),
      )}
    </>
  )
}

/** Renders the engine's blocks as React elements (no innerHTML, Trusted Types safe). */
function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((b, i) =>
        b.type === 'p' ? (
          <p key={i}>
            {b.lines.map((line, j) => (
              <span key={j}>
                {j > 0 && <br />}
                <InlineParts parts={line} />
              </span>
            ))}
          </p>
        ) : (
          <ul key={i}>
            {b.items.map((item, j) => (
              <li key={j}>
                <InlineParts parts={item} />
              </li>
            ))}
          </ul>
        ),
      )}
    </>
  )
}
