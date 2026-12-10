import { useCallback, useEffect, useState } from 'react'
import { Copy, UserPlus } from 'lucide-react'
import { useT, type TKey } from '../i18n'
import { toast } from '../components/uiHooks'
import { addMember, listMembers, removeMember, setMemberRole, type Member, type MemberRole } from './backend/members'
import { fnErrorText } from './backend/functions'
import { errorText } from './errorText'
import { reloadRemote, SYNC_ERROR } from './store'

const ROLES: MemberRole[] = ['owner', 'editor', 'viewer']

/** Client page: who works on this client, and (owners) adding, changing and removing people. */
export function MembersPanel({ clientId }: { clientId: string }) {
  const t = useT()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [failed, setFailed] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<MemberRole>('editor')
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState('')

  const load = useCallback(() => {
    listMembers(clientId)
      .then((m) => {
        setMembers(m)
        setFailed('')
      })
      .catch((e: unknown) => setFailed(errorText(t, e)))
  }, [clientId, t])
  useEffect(() => {
    load()
    // roles may change in another place: refresh when coming back and after a refused change
    window.addEventListener('focus', load)
    window.addEventListener(SYNC_ERROR, load)
    return () => {
      window.removeEventListener('focus', load)
      window.removeEventListener(SYNC_ERROR, load)
    }
  }, [load])

  const owner = members?.some((m) => m.isMe && m.role === 'owner') ?? false
  const trimmed = email.trim().toLowerCase()
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toast(errorText(t, e))
    } finally {
      setBusy(false)
      load()
    }
  }

  const add = () =>
    run(async () => {
      setLink('')
      const r = await addMember({ clientId, email: trimmed, role })
      if (!r.ok) {
        toast(r.err.error === 'already_member' ? t('out.mem.already') : r.err.error === 'bad_request' ? t('out.mem.badEmail') : fnErrorText(t, r.err))
        return
      }
      setEmail('')
      if (r.data.status === 'link' && r.data.link) setLink(r.data.link)
      toast(t(`out.mem.${r.data.status}` as TKey, { email: trimmed }))
    })

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      toast(t('out.wh.copied'))
    } catch {
      toast(link)
    }
  }

  if (failed) return <div className="card error" style={{ padding: 14 }}>{failed}</div>
  if (!members) return <div className="card muted" style={{ padding: 14 }}>{t('out.sync.loading')}</div>

  return (
    <div className="card" style={{ padding: 14, display: 'grid', gap: 10 }}>
      <div className="list">
        {members.map((m) => (
          <div key={m.userId} className="list-item">
            <div className="grow">
              <div className="title">{m.email}{m.isMe ? ` (${t('out.mem.you')})` : ''}</div>
              <div className="sub">{t(`out.mem.roleHint.${m.role}` as TKey)}</div>
            </div>
            {owner ? (
              <select
                className="input"
                style={{ width: 'auto' }}
                aria-label={t('out.mem.role')}
                value={m.role}
                disabled={busy}
                onChange={(e) => void run(() => setMemberRole(clientId, m.userId, e.target.value as MemberRole))}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>{t(`out.mem.role.${r}` as TKey)}</option>
                ))}
              </select>
            ) : (
              <span className="chip">{t(`out.mem.role.${m.role}` as TKey)}</span>
            )}
            {(owner || m.isMe) && (
              <button
                className="btn small danger ghost"
                disabled={busy}
                onClick={() => {
                  if (!confirm(m.isMe ? t('out.mem.leaveConfirm') : t('out.mem.removeConfirm', { email: m.email }))) return
                  void run(async () => {
                    await removeMember(clientId, m.userId)
                    if (m.isMe) await reloadRemote() // the client disappears from this account
                  })
                }}
              >
                {m.isMe ? t('out.mem.leave') : t('out.mem.remove')}
              </button>
            )}
          </div>
        ))}
      </div>
      {owner ? (
        <form
          className="row-gap"
          style={{ flexWrap: 'wrap' }}
          onSubmit={(e) => {
            e.preventDefault()
            if (validEmail && !busy) void add()
          }}
        >
          <input
            className="input grow"
            style={{ minWidth: 200 }}
            type="email"
            placeholder={t('out.mem.emailPh')}
            aria-label={t('field.email')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <select className="input" style={{ width: 'auto' }} aria-label={t('out.mem.role')} value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>{t(`out.mem.role.${r}` as TKey)}</option>
            ))}
          </select>
          <button className="btn primary" type="submit" disabled={busy || !validEmail}>
            <UserPlus size={16} /> {t('out.mem.add')}
          </button>
        </form>
      ) : (
        <span className="muted small">{t('out.mem.ownerOnly')}</span>
      )}
      {link && (
        <div className="issue warn" style={{ alignItems: 'center' }}>
          <span className="grow small">{t('out.mem.linkHint')}</span>
          <button className="btn small" onClick={() => void copy()}>
            <Copy size={14} /> {t('out.wh.copy')}
          </button>
        </div>
      )}
      {owner && <span className="muted small">{t('out.mem.note')}</span>}
    </div>
  )
}
