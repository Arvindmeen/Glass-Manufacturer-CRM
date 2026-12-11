import { useRef, useState } from 'react'
import { FileUp, History, Plus, X } from 'lucide-react'
import { useT, type TKey } from '../i18n'
import { Field, Sheet } from '../components/ui'
import { toast, useClosing } from '../components/uiHooks'
import type { Lead } from './types'
import { applyImport, blankLead, deleteLeads, findLeadByEmail, getOutreach, isRemoteMode, saveLead } from './store'
import { LeadTimeline } from './LeadTimeline'
import { customKey, ImportFormatError, normalizeUid, normalizeWebsite, parseLeadFile, planImport, type DuplicateMode, type ImportPlan, type RawRow } from './leadImport'
import { EMAIL_RE, WEBSITE_RE } from './validate'

const UID_RE = /^CHE-\d{3}\.\d{3}\.\d{3}$/

/* ---------- single lead ---------- */

export function LeadForm({ clientId, lead, onClose }: { clientId: string; lead?: Lead; onClose: () => void }) {
  const t = useT()
  const [closing, close] = useClosing(onClose)
  const isNew = !lead
  const [d, setD] = useState<Lead>(lead ?? blankLead(clientId))
  const [tags, setTags] = useState(d.tags.join(', '))
  const [custom, setCustom] = useState<[string, string][]>(() => Object.entries(d.custom))
  const [submitted, setSubmitted] = useState(false)
  const [history, setHistory] = useState(false)
  const set = <K extends keyof Lead>(k: K) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value }))

  const email = d.email.trim().toLowerCase()
  const emailErr: TKey | null = email && !EMAIL_RE.test(email) ? 'out.err.email' : email && findLeadByEmail(clientId, email, d.id) ? 'out.lead.dupEmail' : null
  const nameErr = !d.companyName.trim()
  // manual entry: a UID must be a full Swiss UID, a website a real address (the import stays lenient)
  const uidErr = d.uid.trim() !== '' && !UID_RE.test(normalizeUid(d.uid))
  const webErr = d.website.trim() !== '' && !WEBSITE_RE.test(d.website.trim())
  const ok = !nameErr && !emailErr && !uidErr && !webErr

  return (
    <>
    <Sheet
      title={isNew ? t('out.lead.new') : d.companyName}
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
                  deleteLeads([d.id])
                  onClose()
                }
              }}
            >
              {t('common.delete')}
            </button>
          )}
          {!isNew && isRemoteMode() && (
            <button className="btn ghost" type="button" onClick={() => setHistory(true)}>
              <History size={16} /> {t('out.lead.history')}
            </button>
          )}
          <span className="grow" />
          <button className="btn" type="button" onClick={close}>
            {t('common.cancel')}
          </button>
          <button className="btn primary edit-only" type="submit" form="lead-form" disabled={submitted && !ok}>
            {t('common.save')}
          </button>
        </>
      }
    >
      <form
        id="lead-form"
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          setSubmitted(true)
          if (!ok) return
          const customObj: Record<string, string> = {}
          for (const [k, v] of custom) {
            const key = customKey(k)
            if (key && v.trim()) customObj[key] = v.trim()
          }
          saveLead({
            ...d,
            uid: normalizeUid(d.uid),
            website: normalizeWebsite(d.website),
            tags: [...new Set(tags.split(/[;,]/).map((x) => x.trim()).filter(Boolean))],
            custom: customObj,
          })
          close()
        }}
      >
        <div className="row">
          <Field label={t('out.lead.company')}>
            <input className="input" value={d.companyName} onChange={set('companyName')} autoFocus={isNew} />
            {submitted && nameErr && <span className="error">{t('out.err.required')}</span>}
          </Field>
          <Field label={t('out.lead.legalForm')}>
            <input className="input" value={d.legalForm} onChange={set('legalForm')} placeholder="AG, GmbH …" />
          </Field>
        </div>
        <div className="row">
          <Field label={t('out.lead.email')}>
            <input className="input" type="email" value={d.email} onChange={set('email')} spellCheck={false} autoCapitalize="off" />
            {emailErr && <span className="error">{t(emailErr)}</span>}
          </Field>
          <Field label={t('out.lead.contact')}>
            <input className="input" value={d.contactName} onChange={set('contactName')} />
          </Field>
        </div>
        <Field label={t('out.lead.address')}>
          <input className="input" value={d.address} onChange={set('address')} />
        </Field>
        <div className="row">
          <Field label={t('out.lead.canton')}>
            <input className="input" value={d.canton} onChange={set('canton')} maxLength={2} style={{ textTransform: 'uppercase' }} />
          </Field>
          <Field label={t('out.lead.uid')}>
            <input className="input" value={d.uid} onChange={set('uid')} placeholder="CHE-123.456.789" />
            {uidErr && <span className="error">{t('out.err.uid')}</span>}
          </Field>
        </div>
        <Field label={t('out.lead.website')}>
          <input className="input" value={d.website} onChange={set('website')} inputMode="url" />
          {webErr && <span className="error">{t('out.err.website')}</span>}
        </Field>
        <Field label={t('out.lead.purpose')}>
          <textarea className="textarea" rows={2} value={d.purpose} onChange={set('purpose')} />
        </Field>
        <div className="row">
          <Field label={t('out.lead.source')}>
            <input className="input" value={d.source} onChange={set('source')} placeholder="zefix, simap, research …" />
          </Field>
          <Field label={t('out.lead.tags')}>
            <input className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="bau, bern" />
          </Field>
        </div>
        <Field label={t('out.lead.note')}>
          <textarea className="textarea" rows={2} value={d.researchNote} onChange={set('researchNote')} />
        </Field>

        <Field label={t('out.lead.custom')} group>
          <div className="stack" style={{ gap: 8 }}>
            {custom.map(([k, v], i) => (
              <div key={i} className="custom-row">
                <input
                  className="input"
                  value={k}
                  placeholder="tender_title"
                  aria-label={t('out.lead.customKey')}
                  spellCheck={false}
                  onChange={(e) => setCustom((c) => c.map((row, j) => (j === i ? [e.target.value, row[1]] : row)))}
                />
                <input
                  className="input"
                  value={v}
                  aria-label={t('out.lead.customValue')}
                  onChange={(e) => setCustom((c) => c.map((row, j) => (j === i ? [row[0], e.target.value] : row)))}
                />
                <button type="button" className="btn ghost icon" aria-label={t('common.delete')} onClick={() => setCustom((c) => c.filter((_, j) => j !== i))}>
                  <X size={16} />
                </button>
              </div>
            ))}
            <button type="button" className="btn small" style={{ justifySelf: 'start' }} onClick={() => setCustom((c) => [...c, ['', '']])}>
              <Plus size={16} /> {t('out.lead.addCustom')}
            </button>
            {custom.some(([k]) => k.trim() && customKey(k) !== k.trim()) && (
              <span className="muted small">{t('out.lead.customKeyHint', { example: customKey(custom.find(([k]) => k.trim() && customKey(k) !== k.trim())![0]) })}</span>
            )}
          </div>
        </Field>
      </form>
    </Sheet>
    {history && lead && <LeadTimeline leadId={lead.id} title={lead.companyName} onClose={() => setHistory(false)} />}
    </>
  )
}

/* ---------- import ---------- */

const ERR_KEY: Record<'company' | 'email', TKey> = { company: 'out.imp.errCompany', email: 'out.imp.errEmail' }

export function ImportSheet({ clientId, onClose }: { clientId: string; onClose: () => void }) {
  const t = useT()
  const [closing, close] = useClosing(onClose)
  const fileRef = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState('')
  const [text, setText] = useState('')
  const [rows, setRows] = useState<RawRow[] | null>(null)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<DuplicateMode>('skip')
  const [batchTag, setBatchTag] = useState('')

  const read = (content: string, name: string) => {
    setError('')
    try {
      const r = parseLeadFile(content, name)
      setRows(r)
      if (r.length === 0) setError(t('out.imp.empty'))
    } catch (e) {
      setRows(null)
      setError(e instanceof ImportFormatError ? t('out.imp.badJson') : t('out.imp.unreadable'))
    }
  }

  const existing = getOutreach().leads.filter((l) => l.clientId === clientId)
  const plan: ImportPlan | null = rows && rows.length ? planImport(rows, existing, mode) : null
  const count = plan ? plan.add.length + plan.update.length : 0

  return (
    <Sheet
      title={t('out.imp.title')}
      onClose={close}
      closing={closing}
      wide
      footer={
        <>
          <span className="grow" />
          <button className="btn" type="button" onClick={close}>
            {t('common.cancel')}
          </button>
          <button
            className="btn primary"
            type="button"
            disabled={!plan || count === 0}
            onClick={() => {
              if (!plan) return
              // optional tag on every imported lead: the batch becomes a list a campaign can select
              const tag = batchTag.trim()
              const withTag = <T extends { tags: string[] }>(f: T): T => (tag ? { ...f, tags: [...new Set([...f.tags, tag])] } : f)
              const r = applyImport(clientId, tag ? { ...plan, add: plan.add.map(withTag), update: plan.update.map((u) => ({ ...u, fields: withTag(u.fields) })) } : plan)
              toast(t('out.imp.done', { added: r.added, updated: r.updated }))
              close()
            }}
          >
            {t('out.imp.run', { n: count })}
          </button>
        </>
      }
    >
      <div className="form">
        <div className="row-gap">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.json,.tsv,.txt,text/csv,application/json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              setFileName(f.name)
              setText('')
              read(await f.text(), f.name)
            }}
          />
          <button type="button" className="btn primary" onClick={() => fileRef.current?.click()}>
            <FileUp size={18} /> {t('out.imp.pick')}
          </button>
          {fileName && <span className="chip">{fileName}</span>}
        </div>
        <Field label={t('out.imp.paste')}>
          <textarea
            className="textarea mono"
            rows={4}
            value={text}
            placeholder={'company_name,email,canton,custom.tender_title\nMuster Bau AG,info@musterbau.ch,BE,Schulhaus'}
            onChange={(e) => {
              setText(e.target.value)
              setFileName('')
              if (e.target.value.trim()) read(e.target.value, '')
              else {
                setRows(null)
                setError('')
              }
            }}
          />
        </Field>
        <span className="muted small">{t('out.imp.schemaHint')}</span>

        <Field label={t('out.imp.duplicates')} group>
          <div className="segmented" style={{ width: 'auto' }}>
            {(['skip', 'update'] as const).map((m) => (
              <button key={m} type="button" className={mode === m ? 'active' : ''} aria-pressed={mode === m} onClick={() => setMode(m)}>
                {t(m === 'skip' ? 'out.imp.skip' : 'out.imp.update')}
              </button>
            ))}
          </div>
        </Field>

        <Field label={t('out.imp.batchTag')}>
          <input className="input" value={batchTag} onChange={(e) => setBatchTag(e.target.value)} placeholder="simap-2026-12" />
        </Field>

        {error && <div className="error" role="alert">{error}</div>}

        {plan && (
          <div className="card kv" aria-live="polite">
            <ReportRow label={t('out.imp.rows')} value={plan.total} />
            <ReportRow label={t('out.imp.new')} value={plan.add.length} tone="ok" />
            {mode === 'update' ? (
              <ReportRow label={t('out.imp.updated')} value={plan.update.length} tone="primary" />
            ) : (
              <ReportRow label={t('out.imp.skipped')} value={plan.skippedExisting} />
            )}
            <ReportRow label={t('out.imp.dupFile')} value={plan.duplicatesInFile.length} tone={plan.duplicatesInFile.length ? 'warn' : undefined} detail={plan.duplicatesInFile.slice(0, 8).map((d) => `#${d.row} ${d.key}`).join(', ')} />
            <ReportRow label={t('out.imp.invalid')} value={plan.invalid.length} tone={plan.invalid.length ? 'danger' : undefined} detail={plan.invalid.slice(0, 8).map((d) => `#${d.row} ${t(ERR_KEY[d.error])}`).join(', ')} />
            <ReportRow label={t('out.imp.noEmail')} value={plan.withoutEmail} tone={plan.withoutEmail ? 'warn' : undefined} />
            {plan.extraColumns.length > 0 && <ReportRow label={t('out.imp.extra')} value={plan.extraColumns.length} tone="primary" detail={plan.extraColumns.join(', ')} />}
          </div>
        )}
      </div>
    </Sheet>
  )
}

function ReportRow({ label, value, tone, detail }: { label: string; value: number; tone?: 'ok' | 'warn' | 'danger' | 'primary'; detail?: string }) {
  return (
    <div className="kv-row">
      <span className="muted">{label}</span>
      <span>
        <span className={`chip${tone ? ` ${tone}` : ''}`}>{value}</span>
        {detail && <span className="muted small" style={{ marginLeft: 8 }}>{detail}</span>}
      </span>
    </div>
  )
}
