import { useMemo, useState } from 'react'
import { Ban, Plus, Trash2 } from 'lucide-react'
import { useLocale, useT } from '../i18n'
import { formatDate } from '../lib/format'
import { Field, Section, Sheet } from '../components/ui'
import { toast } from '../components/uiHooks'
import { ToggleChips } from '../components/Dropdown'
import type { Campaign } from './types'
import { addCampaignBlocks, addSuppressions, removeCampaignBlock, useOutreach } from './store'
import { isDomainEntry, parseBlockList } from './validate'
import { isBlocked } from '../../supabase/functions/_shared/outreach/queue.ts'

/** Public mail providers: blocking one of them blocks every private address there. */
const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.ch', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.de',
  'icloud.com', 'me.com', 'gmx.ch', 'gmx.net', 'gmx.de', 'gmx.at', 'bluewin.ch', 'sunrise.ch', 'hispeed.ch', 'web.de',
  't-online.de', 'protonmail.com', 'proton.me', 'aol.com',
])

type Scope = 'campaign' | 'all'

/** Leads of this client that the entries would block. */
function useAffected(clientId: string, entries: string[]) {
  const { leads } = useOutreach()
  return useMemo(() => {
    if (!entries.length) return 0
    const set = new Set(entries)
    return leads.filter((l) => l.clientId === clientId && l.email && isBlocked(set, l.email)).length
  }, [leads, clientId, entries])
}

/** Saves entries to the chosen list and says how many were new. */
function block(clientId: string, campaign: Pick<Campaign, 'id' | 'clientId'> | null, scope: Scope, entries: string[], note: string, t: ReturnType<typeof useT>) {
  const n = scope === 'campaign' && campaign ? addCampaignBlocks(campaign, entries, note.trim()) : addSuppressions(clientId, entries, note.trim())
  toast(n ? t('out.blk.added', { n }) : t('out.blk.nothingNew'))
}

function ScopeChoice({ scope, onChange }: { scope: Scope; onChange: (s: Scope) => void }) {
  const t = useT()
  return (
    <Field label={t('out.blk.where')} group>
      <ToggleChips
        options={[
          { value: 'campaign', label: t('out.blk.forCampaign') },
          { value: 'all', label: t('out.blk.forAll') },
        ]}
        selected={[scope]}
        onToggle={(v) => onChange(v as Scope)}
      />
    </Field>
  )
}

function Warnings({ clientId, entries }: { clientId: string; entries: string[] }) {
  const t = useT()
  const affected = useAffected(clientId, entries)
  const free = entries.filter((e) => isDomainEntry(e) && FREE_MAIL.has(e.slice(1)))
  return (
    <>
      {entries.length > 0 && <span className="muted small">{t('out.blk.affects', { n: affected })}</span>}
      {free.map((e) => (
        <span key={e} className="small warn">
          {t('out.blk.freeMail', { domain: e.slice(1) })}
        </span>
      ))}
    </>
  )
}

/**
 * Block one address in a few taps, e.g. from a reply "please never contact me again":
 * only the address or its whole domain, for this campaign or for all campaigns.
 */
export function BlockSheet({
  clientId,
  campaign,
  email,
  note: initialNote = '',
  onClose,
}: {
  clientId: string
  campaign?: Pick<Campaign, 'id' | 'clientId'> | null
  email: string
  note?: string
  onClose: () => void
}) {
  const t = useT()
  const e = email.trim().toLowerCase()
  const domain = e.includes('@') ? '@' + e.split('@').pop() : ''
  const [what, setWhat] = useState<'address' | 'domain'>('address')
  const [scope, setScope] = useState<Scope>('all')
  const [note, setNote] = useState(initialNote)
  const entry = what === 'domain' && domain ? domain : e
  const entries = useMemo(() => [entry], [entry])
  return (
    <Sheet
      title={t('out.blk.sheetTitle', { email: e })}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          onClick={() => {
            block(clientId, campaign ?? null, campaign ? scope : 'all', entries, note, t)
            onClose()
          }}
        >
          <Ban size={16} /> {t('out.blk.block')}
        </button>
      }
    >
      <div className="form">
        <Field label={t('out.blk.what')} group>
          <ToggleChips
            options={[
              { value: 'address', label: t('out.blk.address') },
              ...(domain ? [{ value: 'domain', label: t('out.blk.domain', { domain: domain.slice(1) }) }] : []),
            ]}
            selected={[what]}
            onToggle={(v) => setWhat(v as 'address' | 'domain')}
          />
        </Field>
        {campaign && <ScopeChoice scope={scope} onChange={setScope} />}
        <Field label={t('out.blk.note')}>
          <input className="input" value={note} onChange={(ev) => setNote(ev.target.value)} placeholder={t('out.blk.notePh')} maxLength={300} />
        </Field>
        <Warnings clientId={clientId} entries={entries} />
      </div>
    </Sheet>
  )
}

/** Paste many addresses / domains; for the suppression list (all campaigns) or, with a campaign, a choice. */
export function BlockListSheet({
  clientId,
  campaign,
  initialScope = 'campaign',
  onClose,
}: {
  clientId: string
  campaign?: Pick<Campaign, 'id' | 'clientId'> | null
  initialScope?: Scope
  onClose: () => void
}) {
  const t = useT()
  const [text, setText] = useState('')
  const [scope, setScope] = useState<Scope>(campaign ? initialScope : 'all')
  const [note, setNote] = useState('')
  const { valid, invalid } = useMemo(() => parseBlockList(text), [text])
  return (
    <Sheet
      title={campaign ? t('out.blk.add') : t('out.sup.add')}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={valid.length === 0}
          onClick={() => {
            block(clientId, campaign ?? null, scope, valid, note, t)
            onClose()
          }}
        >
          {campaign ? t('out.blk.addN', { n: valid.length }) : t('out.sup.addN', { n: valid.length })}
        </button>
      }
    >
      <div className="form">
        <textarea className="textarea mono" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={campaign ? t('out.blk.addPh') : t('out.sup.addPh')} autoFocus />
        {invalid.length > 0 && <span className="small" style={{ color: 'var(--danger)' }}>{t('out.sup.invalid', { n: invalid.length })} {invalid.slice(0, 5).join(', ')}</span>}
        {valid.length > 0 && (
          <Field label={t('out.blk.preview')} group>
            <div className="chips">
              {valid.slice(0, 30).map((v) => (
                <span key={v} className="chip">
                  {v}
                </span>
              ))}
              {valid.length > 30 && <span className="chip">+{valid.length - 30}</span>}
            </div>
          </Field>
        )}
        {campaign && <ScopeChoice scope={scope} onChange={setScope} />}
        <Field label={t('out.blk.note')}>
          <input className="input" value={note} onChange={(ev) => setNote(ev.target.value)} placeholder={t('out.blk.notePh')} maxLength={300} />
        </Field>
        <Warnings clientId={clientId} entries={valid} />
      </div>
    </Sheet>
  )
}

/** Campaign page section: this campaign's own block list. */
export function CampaignBlocks({ campaign, saved }: { campaign: Campaign; saved: boolean }) {
  const t = useT()
  const locale = useLocale()
  const { campaignBlocks } = useOutreach()
  const [adding, setAdding] = useState(false)
  const list = campaignBlocks.filter((b) => b.campaignId === campaign.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const running = campaign.status === 'running' || campaign.status === 'paused'
  return (
    <Section
      title={t('out.blk.title')}
      action={
        saved ? (
          <button type="button" className="btn small edit-only" onClick={() => setAdding(true)}>
            <Plus size={16} /> {t('out.blk.block')}
          </button>
        ) : undefined
      }
    >
      {!saved ? (
        <div className="muted small">{t('out.blk.saveFirst')}</div>
      ) : (
        <>
          <p className="muted small" style={{ marginTop: 0 }}>
            {t('out.blk.intro')}
            {running && ` ${t('out.blk.queuedNote')}`}
          </p>
          <div className="list">
            {list.length === 0 && <div className="empty">{t('out.blk.none')}</div>}
            {list.map((b) => (
              <div key={b.entry} className="list-item" style={{ cursor: 'default' }}>
                <div className="grow">
                  <div className="title">{b.entry}</div>
                  <div className="sub">{[formatDate(b.createdAt, locale), b.note].filter(Boolean).join(' · ')}</div>
                </div>
                {isDomainEntry(b.entry) && <span className="chip">{t('out.sup.domain')}</span>}
                <button
                  type="button"
                  className="btn small ghost icon edit-only"
                  aria-label={t('common.delete')}
                  title={t('common.delete')}
                  onClick={() => confirm(t('out.blk.confirmRemove', { entry: b.entry })) && removeCampaignBlock(campaign.id, b.entry)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      {adding && <BlockListSheet clientId={campaign.clientId} campaign={campaign} onClose={() => setAdding(false)} />}
    </Section>
  )
}
