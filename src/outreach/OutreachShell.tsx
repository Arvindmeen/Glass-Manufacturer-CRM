import { Suspense, useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import { Outlet } from 'react-router-dom'
import { Cloud, HardDrive, LogOut, RefreshCw, Upload } from 'lucide-react'
import { useT } from '../i18n'
import { Field } from '../components/ui'
import { toast } from '../components/uiHooks'
import { getAuth, sendMagicLink, signInWithPassword, signOut, signUp, startAuth, subscribeAuth, supabaseConfigured } from './backend/supabase'
import { clearRemoteCache, enterLocal, enterRemote, hideUploadOffer, localSummary, reloadRemote, reloadRemoteIfStale, SYNC_ERROR, SYNC_READ_ONLY, uploadLocalToRemote, useStoreStatus } from './store'
import { errorDetail, errorText } from './errorText'

const useAuth = () => useSyncExternalStore(subscribeAuth, getAuth)

/**
 * Wraps every /outreach screen. Without Supabase settings it runs on the browser store;
 * with them it asks for a login and works on the database (RLS: only the user's clients).
 */
export function OutreachShell() {
  const t = useT()
  const auth = useAuth()
  const store = useStoreStatus()
  const userId = auth.status === 'signed-in' ? auth.session.user.id : null

  useEffect(() => startAuth(), [])

  useEffect(() => {
    if (userId) void enterRemote(userId)
    else enterLocal()
  }, [userId])

  useEffect(() => {
    const onErr = (e: Event) => {
      const msg = String((e as CustomEvent).detail ?? '')
      toast(msg === SYNC_READ_ONLY ? t('out.sync.readOnly') : t('out.sync.failed', { msg: errorDetail(t, msg) }))
    }
    window.addEventListener(SYNC_ERROR, onErr)
    // Pick up changes made by teammates when coming back to the tab (at most every 30 s).
    const onFocus = () => reloadRemoteIfStale(30_000)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener(SYNC_ERROR, onErr)
      window.removeEventListener('focus', onFocus)
    }
  }, [t])

  if (auth.status === 'loading') return <div className="empty">{t('out.sync.loading')}</div>
  if (auth.status === 'signed-out') return <Login />

  // Signed in, but the store has not switched to this user's database yet (that happens in the effect above):
  // wait, so a page opened by link does not see the empty browser store and send the user away.
  if (auth.status === 'signed-in' && (store.mode !== 'remote' || store.userId !== userId)) return <div className="empty">{t('out.sync.loading')}</div>

  if (auth.status === 'signed-in' && store.mode === 'remote' && store.state !== 'ready') {
    return (
      <>
        <StatusBar />
        {store.state === 'loading' ? (
          <div className="empty">{t('out.sync.loading')}</div>
        ) : (
          <div className="card" style={{ padding: 16, display: 'grid', gap: 10 }}>
            <div className="error">{t('out.sync.loadFailed', { msg: errorDetail(t, store.error ?? '') })}</div>
            <span className="muted small">{t('out.sync.migrationsHint')}</span>
            <button className="btn" style={{ justifySelf: 'start' }} onClick={() => void reloadRemote()}>
              <RefreshCw size={16} /> {t('out.sync.retry')}
            </button>
          </div>
        )}
      </>
    )
  }

  return (
    <>
      <StatusBar />
      <Suspense fallback={<div className="empty" />}>
        <Outlet />
      </Suspense>
    </>
  )
}

function StatusBar() {
  const t = useT()
  const auth = useAuth()
  const store = useStoreStatus()
  const [uploading, setUploading] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  if (auth.status !== 'signed-in') {
    return (
      <div className="sync-bar">
        <HardDrive size={14} />
        <span>{t(supabaseConfigured ? 'out.sync.local' : 'out.sync.localOnly')}</span>
      </div>
    )
  }

  const local = localSummary()
  const offerUpload = !dismissed && !local.hidden && store.mode === 'remote' && store.state === 'ready' && local.clients > 0

  return (
    <>
      <div className="sync-bar">
        <Cloud size={14} />
        <span className="grow">{t('out.sync.remote', { email: auth.session.user.email ?? '' })}</span>
        <button className="btn small ghost" onClick={() => void reloadRemote()} aria-label={t('out.sync.reload')} title={t('out.sync.reload')}>
          <RefreshCw size={14} />
        </button>
        <button
          className="btn small ghost"
          onClick={() => {
            clearRemoteCache()
            void signOut()
          }}
        >
          <LogOut size={14} /> {t('out.sync.signOut')}
        </button>
      </div>
      {offerUpload && (
        <div className="issue warn" style={{ alignItems: 'center' }}>
          <Upload size={16} />
          <span className="grow">{t('out.sync.uploadOffer', { clients: local.clients, leads: local.leads })}</span>
          <button
            className="btn small primary"
            disabled={uploading}
            onClick={async () => {
              setUploading(true)
              try {
                await uploadLocalToRemote()
                toast(t('out.sync.uploaded'))
                setDismissed(true)
              } catch (e) {
                toast(t('out.sync.failed', { msg: errorDetail(t, e) }))
              } finally {
                setUploading(false)
              }
            }}
          >
            {t('out.sync.upload')}
          </button>
          <button
            className="btn small ghost"
            onClick={() => {
              hideUploadOffer()
              setDismissed(true)
            }}
          >
            {t('common.hide')}
          </button>
        </div>
      )}
    </>
  )
}

function Login() {
  const t = useT()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    setInfo('')
    try {
      await fn()
    } catch (e) {
      setError(errorText(t, e))
    } finally {
      setBusy(false)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      if (mode === 'signin') await signInWithPassword(email.trim(), password)
      else {
        const r = await signUp(email.trim(), password)
        if (r.needsConfirmation) setInfo(t('out.auth.confirmEmail'))
      }
    })
  }

  return (
    <div className="login-wrap">
      <form className="card form login-card" onSubmit={submit}>
        <h1 style={{ margin: 0 }}>{t('nav.outreach')}</h1>
        <span className="muted small">{t('out.auth.intro')}</span>
        <Field label={t('field.email')}>
          <input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field label={t('gate.password')}>
          <input
            className="input"
            type="password"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={mode === 'signup' ? 8 : undefined}
            required
          />
        </Field>
        {error && <div className="error" role="alert">{error}</div>}
        {info && <div className="issue ok">{info}</div>}
        <button className="btn primary block" type="submit" disabled={busy || !email || !password}>
          {mode === 'signin' ? t('out.auth.signIn') : t('out.auth.signUp')}
        </button>
        <div className="row-gap" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn small ghost" onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}>
            {mode === 'signin' ? t('out.auth.toSignUp') : t('out.auth.toSignIn')}
          </button>
          <button
            type="button"
            className="btn small ghost"
            disabled={busy || !email}
            onClick={() =>
              void run(async () => {
                await sendMagicLink(email.trim())
                setInfo(t('out.auth.linkSent'))
              })
            }
          >
            {t('out.auth.magicLink')}
          </button>
        </div>
      </form>
    </div>
  )
}
