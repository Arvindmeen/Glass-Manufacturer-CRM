import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { CheckCircle2, LinkIcon, MailX } from 'lucide-react'
import { confirmUnsubscribe } from './backend/functions'

/**
 * /u/:token — public page behind the unsubscribe link in every outreach email. Shown to
 * recipients (not CRM users), so it has no navigation and is always in German and English.
 * Opening the page changes nothing; the button confirms (link scanners open links too).
 */
export function UnsubscribePage() {
  const { token = '' } = useParams()
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'test' | 'invalid' | 'error'>('idle')
  const [company, setCompany] = useState('')

  const confirm = async () => {
    setState('busy')
    const r = await confirmUnsubscribe(token)
    setCompany(r.company ?? '')
    // a broken or incomplete link cannot work on a second try: say so instead of showing the button again
    setState(r.ok ? (r.test ? 'test' : 'done') : r.error === 'invalid_token' || r.error === 'not_found' ? 'invalid' : 'error')
  }

  return (
    <main className="unsub-page">
      <div className="card unsub-card">
        {state === 'done' || state === 'test' ? (
          <>
            <CheckCircle2 size={36} className="unsub-icon ok" />
            <h1>Sie wurden abgemeldet.</h1>
            <p>{company ? `Sie erhalten keine weiteren E-Mails von ${company}.` : 'Sie erhalten keine weiteren E-Mails von uns.'}</p>
            <p className="muted" lang="en">{company ? `You have been unsubscribed and will not receive further emails from ${company}.` : 'You have been unsubscribed and will not receive further emails from us.'}</p>
            {state === 'test' && <p className="muted small">Test-E-Mail: es wurde nichts gespeichert. / Test email: nothing was recorded.</p>}
          </>
        ) : state === 'invalid' || !token ? (
          <>
            <LinkIcon size={36} className="unsub-icon" />
            <h1>Link ungültig</h1>
            <p>Dieser Abmelde-Link ist unvollständig oder ungültig. Bitte öffnen Sie den Link direkt aus der E-Mail – oder antworten Sie einfach auf die E-Mail mit «Abmelden».</p>
            <p className="muted" lang="en">This unsubscribe link is incomplete or not valid. Please open the link straight from the email – or simply reply to the email with “unsubscribe”.</p>
          </>
        ) : (
          <>
            <MailX size={36} className="unsub-icon" />
            <h1>Abmelden</h1>
            <p>Möchten Sie keine weiteren E-Mails von uns erhalten?</p>
            <p className="muted" lang="en">Unsubscribe – do you no longer want to receive emails from us?</p>
            <button className="btn primary" onClick={confirm} disabled={state === 'busy' || !token}>
              {state === 'busy' ? '…' : 'Abmelden bestätigen / Confirm'}
            </button>
            {state === 'error' && (
              <p className="unsub-error" role="alert">
                Das hat nicht geklappt. Bitte antworten Sie einfach auf die E-Mail mit «Abmelden».
                <br />
                <span lang="en">That did not work. Please simply reply to the email with “unsubscribe”.</span>
              </p>
            )}
          </>
        )}
      </div>
    </main>
  )
}
