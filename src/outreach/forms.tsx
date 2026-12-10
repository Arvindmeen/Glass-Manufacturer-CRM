import { useState, type ReactNode } from 'react'
import { useLocale, useT, type TKey } from '../i18n'
import { Field, Sheet } from '../components/ui'
import { useClosing } from '../components/uiHooks'
import { ToggleChips } from '../components/Dropdown'
import { weekdayLabels } from './format'
import type { OutreachClient, SendingDomain } from './types'
import { blankClient, blankDomain, createClient, deleteClient, deleteDomain, getOutreach, isSlugTaken, saveClient, saveDomain, suggestSlug } from './store'
import { errorText } from './errorText'
import { mergeEdits } from './patch'
import { toast } from '../components/uiHooks'
import { isSubdomain, normalizeDomain, validateClient, validateDomain, type Problems } from './validate'

function FormFooter({ onDelete, onCancel, canSave, busy }: { onDelete?: () => void; onCancel: () => void; canSave: boolean; busy?: boolean }) {
  const t = useT()
  return (
    <>
      {onDelete && (
        <button className="btn danger ghost" type="button" onClick={onDelete}>
          {t('common.delete')}
        </button>
      )}
      <span className="grow" />
      <button className="btn" type="button" onClick={onCancel}>
        {t('common.cancel')}
      </button>
      <button className="btn primary" type="submit" form="outreach-form" disabled={!canSave || busy}>
        {t('common.save')}
      </button>
    </>
  )
}

function Err({ p, k }: { p: Problems; k: string }) {
  const t = useT()
  const key = p[k]
  return key ? <span className="error" role="alert">{t(key as TKey)}</span> : null
}

const pct = (fraction: number) => String(Math.round(fraction * 10000) / 100)

export function ClientForm({ client, onClose, onSaved }: { client?: OutreachClient; onClose: () => void; onSaved?: (c: OutreachClient) => void }) {
  const t = useT()
  const locale = useLocale()
  const [closing, close] = useClosing(onClose)
  const isNew = !client
  const [d, setD] = useState<OutreachClient>(client ?? blankClient())
  // While creating, the short ID follows the name until the user edits it.
  const [slugTouched, setSlugTouched] = useState(!isNew)
  const [bounce, setBounce] = useState(pct(d.bouncePauseRate))
  const [complaint, setComplaint] = useState(pct(d.complaintPauseRate))
  const [cap, setCap] = useState(d.maxPerRecipientDomainPerDay === null ? '' : String(d.maxPerRecipientDomainPerDay))
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [takenSlug, setTakenSlug] = useState('')

  const set = <K extends keyof OutreachClient>(k: K, v: OutreachClient[K]) => setD((x) => ({ ...x, [k]: v }))
  const candidate: OutreachClient = {
    ...d,
    bouncePauseRate: Number(bounce) / 100,
    complaintPauseRate: Number(complaint) / 100,
    maxPerRecipientDomainPerDay: cap.trim() === '' ? null : Number(cap),
  }
  const problems = validateClient(candidate, getOutreach().clients)
  // taken by a client of another account (only the database knows)
  if (takenSlug && takenSlug === d.slug && !problems.slug) problems.slug = 'out.err.slugTaken'
  const ok = Object.keys(problems).length === 0
  // Before the first save attempt, empty required fields are not flagged yet.
  const shown: Problems = submitted
    ? problems
    : Object.fromEntries(Object.entries(problems).filter(([k]) => !(k === 'name' || (k === 'slug' && !d.slug))))

  return (
    <Sheet
      title={isNew ? t('out.newClient') : d.name || t('out.newClient')}
      onClose={close}
      closing={closing}
      wide
      footer={
        <FormFooter
          canSave={ok}
          busy={busy}
          onCancel={close}
          onDelete={
            isNew
              ? undefined
              : () => {
                  if (confirm(t('out.confirmDeleteClient'))) {
                    deleteClient(d.id)
                    onClose()
                  }
                }
          }
        />
      }
    >
      <form
        id="outreach-form"
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          setSubmitted(true)
          if (!ok || busy) return
          if (!isNew) {
            // two statements: inside `onSaved?.(…)` the save would be skipped when there is no onSaved
            const saved = saveClient(mergeEdits(client, candidate, getOutreach().clients.find((x) => x.id === client.id)))
            onSaved?.(saved)
            return close()
          }
          setBusy(true)
          void (async () => {
            try {
              let saved: OutreachClient
              try {
                saved = await createClient(candidate)
              } catch (err) {
                // a generated short ID: quietly try once more with a short suffix
                if (!isSlugTaken(err) || slugTouched) throw err
                const retry = { ...candidate, slug: `${candidate.slug.slice(0, 57)}-${Math.random().toString(36).slice(2, 6)}` }
                saved = await createClient(retry)
              }
              onSaved?.(saved)
              close()
            } catch (err) {
              if (isSlugTaken(err)) setTakenSlug(candidate.slug)
              else toast(errorText(t, err))
            } finally {
              setBusy(false)
            }
          })()
        }}
      >
        <div className="row">
          <Field label={t('out.f.name')}>
            <input
              className="input"
              value={d.name}
              autoFocus={isNew}
              required
              onChange={(e) => {
                const name = e.target.value
                setD((x) => ({ ...x, name, slug: slugTouched ? x.slug : suggestSlug(name, x.id) }))
              }}
            />
            <Err p={shown} k="name" />
          </Field>
          <Field label={t('out.f.slug')}>
            <input
              className="input"
              value={d.slug}
              onChange={(e) => {
                setSlugTouched(true)
                set('slug', e.target.value.toLowerCase())
              }}
              spellCheck={false}
              autoCapitalize="off"
            />
            <Err p={shown} k="slug" />
          </Field>
        </div>

        <h3 className="form-heading">{t('out.section.sender')}</h3>
        <Field label={t('out.f.companyName')}>
          <input className="input" value={d.companyName} onChange={(e) => set('companyName', e.target.value)} />
        </Field>
        <Field label={t('out.f.companyAddress')}>
          <textarea className="textarea" rows={2} value={d.companyAddress} onChange={(e) => set('companyAddress', e.target.value)} />
        </Field>
        <Field label={t('out.f.website')}>
          <input className="input" value={d.website} onChange={(e) => set('website', e.target.value)} inputMode="url" />
          <Err p={shown} k="website" />
        </Field>

        <h3 className="form-heading">{t('out.section.rules')}</h3>
        <Field label={t('out.f.sendDays')} group>
          <ToggleChips
            options={weekdayLabels(locale)}
            selected={d.sendDays.map(String)}
            onToggle={(v) => {
              const n = Number(v)
              set('sendDays', d.sendDays.includes(n) ? d.sendDays.filter((x) => x !== n) : [...d.sendDays, n].sort())
            }}
          />
          <Err p={shown} k="sendDays" />
        </Field>
        <div className="row">
          <Field label={t('out.f.sendStart')}>
            <input className="input" type="time" value={d.sendStart} onChange={(e) => set('sendStart', e.target.value)} />
          </Field>
          <Field label={t('out.f.sendEnd')}>
            <input className="input" type="time" value={d.sendEnd} onChange={(e) => set('sendEnd', e.target.value)} />
          </Field>
        </div>
        <Err p={shown} k="sendWindow" />
        <Field label={t('out.f.timezone')}>
          <input className="input" value={d.timezone} onChange={(e) => set('timezone', e.target.value)} list="outreach-timezones" />
          <datalist id="outreach-timezones">
            {['Europe/Zurich', 'Europe/Berlin', 'Europe/Vienna', 'Europe/London', 'UTC'].map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          <Err p={shown} k="timezone" />
        </Field>
        <div className="row">
          <Field label={t('out.f.spacingMin')}>
            <NumberInput value={d.spacingMinSec} onChange={(v) => set('spacingMinSec', v)} />
          </Field>
          <Field label={t('out.f.spacingMax')}>
            <NumberInput value={d.spacingMaxSec} onChange={(v) => set('spacingMaxSec', v)} />
          </Field>
        </div>
        <Err p={shown} k="spacing" />
        <Field label={t('out.f.recipientCap')}>
          <input className="input" inputMode="numeric" value={cap} placeholder={t('out.f.noCap')} onChange={(e) => setCap(e.target.value.replace(/\D/g, ''))} />
          <Err p={shown} k="maxPerRecipientDomainPerDay" />
        </Field>
        <div className="row">
          <Field label={t('out.f.bounceRate')}>
            <input className="input" inputMode="decimal" value={bounce} onChange={(e) => setBounce(e.target.value.replace(',', '.'))} />
            <Err p={shown} k="bouncePauseRate" />
          </Field>
          <Field label={t('out.f.complaintRate')}>
            <input className="input" inputMode="decimal" value={complaint} onChange={(e) => setComplaint(e.target.value.replace(',', '.'))} />
            <Err p={shown} k="complaintPauseRate" />
          </Field>
        </div>
        <Check label={t('out.f.allowRepeat')} checked={d.allowRepeatContact} onChange={(v) => set('allowRepeatContact', v)} />
        <Check label={t('out.f.trackClicks')} checked={d.trackClicks} onChange={(v) => set('trackClicks', v)} />
        {!isNew && <Check label={t('out.f.archived')} checked={d.archived} onChange={(v) => set('archived', v)} />}
      </form>
    </Sheet>
  )
}

function NumberInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input
      className="input"
      inputMode="numeric"
      value={Number.isFinite(value) ? String(value) : ''}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, '')
        onChange(digits === '' ? NaN : Number(digits))
      }}
    />
  )
}

function Check({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check-row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

export function DomainForm({ clientId, domain, onClose }: { clientId: string; domain?: SendingDomain; onClose: () => void }) {
  const t = useT()
  const [closing, close] = useClosing(onClose)
  const isNew = !domain
  const [d, setD] = useState<SendingDomain>(domain ?? blankDomain(clientId))
  const [submitted, setSubmitted] = useState(false)
  const set = <K extends keyof SendingDomain>(k: K, v: SendingDomain[K]) => setD((x) => ({ ...x, [k]: v }))

  const problems = validateDomain(d, getOutreach().domains)
  const ok = Object.keys(problems).length === 0
  const shown: Problems = submitted ? problems : Object.fromEntries(Object.entries(problems).filter(([, v]) => v !== 'out.err.required'))
  const norm = normalizeDomain(d.domain)
  const mainDomainWarning = norm && !problems.domain && !isSubdomain(norm)

  return (
    <Sheet
      title={isNew ? t('out.newDomain') : d.domain}
      onClose={close}
      closing={closing}
      footer={
        <FormFooter
          canSave={ok}
          onCancel={close}
          onDelete={
            isNew
              ? undefined
              : () => {
                  if (confirm(t('common.confirmDelete'))) {
                    deleteDomain(d.id)
                    onClose()
                  }
                }
          }
        />
      }
    >
      <form
        id="outreach-form"
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          setSubmitted(true)
          if (!ok) return
          saveDomain(domain ? mergeEdits(domain, d, getOutreach().domains.find((x) => x.id === domain.id)) : d)
          close()
        }}
      >
        <Field label={t('out.f.domain')}>
          <input
            className="input"
            value={d.domain}
            autoFocus={isNew}
            placeholder="mail.example.ch"
            spellCheck={false}
            autoCapitalize="off"
            onChange={(e) => {
              const domainValue = e.target.value
              setD((x) => {
                // Suggest the from address on the new domain while it is still empty or generated.
                const oldNorm = normalizeDomain(x.domain)
                const auto = !x.fromEmail || x.fromEmail === `hello@${oldNorm}`
                return { ...x, domain: domainValue, fromEmail: auto && normalizeDomain(domainValue) ? `hello@${normalizeDomain(domainValue)}` : x.fromEmail }
              })
            }}
          />
          <Err p={shown} k="domain" />
          {mainDomainWarning && <span className="chip warn" style={{ alignSelf: 'flex-start' }}>{t('out.hint.subdomain', { domain: norm })}</span>}
        </Field>
        <Field label={t('out.f.fromName')}>
          <input className="input" value={d.fromName} onChange={(e) => set('fromName', e.target.value)} />
        </Field>
        <div className="row">
          <Field label={t('out.f.fromEmail')}>
            <input className="input" type="email" value={d.fromEmail} onChange={(e) => set('fromEmail', e.target.value)} spellCheck={false} autoCapitalize="off" />
            <Err p={shown} k="fromEmail" />
          </Field>
          <Field label={t('out.f.replyTo')}>
            <input className="input" type="email" value={d.replyTo} onChange={(e) => set('replyTo', e.target.value)} spellCheck={false} autoCapitalize="off" />
            <Err p={shown} k="replyTo" />
          </Field>
        </div>
        <Field label={t('out.f.dailyLimit')}>
          <NumberInput value={d.dailyLimit} onChange={(v) => set('dailyLimit', v)} />
          <Err p={shown} k="dailyLimit" />
        </Field>
        <Check label={t('out.f.domainActive')} checked={d.active} onChange={(v) => set('active', v)} />
        <Check label={t('out.f.receiveReplies')} checked={Boolean(d.receiveReplies)} onChange={(v) => set('receiveReplies', v)} />
        {d.receiveReplies && (
          <>
            <div className="muted small">{t('out.hint.receiveReplies', { domain: norm || 'mail.example.ch' })}</div>
            <Field label={t('out.f.forwardTo')}>
              <input className="input" type="email" value={d.forwardTo ?? ''} placeholder={d.replyTo || 'info@example.ch'} onChange={(e) => set('forwardTo', e.target.value)} spellCheck={false} autoCapitalize="off" />
              <Err p={shown} k="forwardTo" />
            </Field>
          </>
        )}
      </form>
    </Sheet>
  )
}
