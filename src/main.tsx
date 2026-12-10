import { Fragment, lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { PASSWORD_GATE_ENABLED } from './config'
import { initAIKey } from './lib/aiServer'
import { initDB } from './store/db'
import { getSettings } from './store/settings'

document.documentElement.lang = getSettings().lang

// Password gate is switched off in src/config.ts until the owner turns it back on.
// The unsubscribe page (/u/…) is for email recipients and is never behind the gate.
const isPublicPage = location.pathname.startsWith('/u/')
// The gate's code is downloaded only while the gate is switched on.
const PasswordGate = lazy(() => import('./components/PasswordGate').then((m) => ({ default: m.PasswordGate })))
const Gate = PASSWORD_GATE_ENABLED && !isPublicPage ? PasswordGate : Fragment

// Load saved data before the first render. The AI key lives on the server: whether the signed-in
// user has one is asked in the background and never delays the first screen.
initAIKey()
void initDB().then(() =>
  createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <Suspense fallback={null}>
        <Gate>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </Gate>
      </Suspense>
    </ErrorBoundary>
  </StrictMode>,
))
