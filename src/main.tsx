import { Fragment, lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { PASSWORD_GATE_ENABLED } from './config'
import { initServerAI } from './lib/aiServer'
import { initVault } from './lib/keyVault'
import { initDB } from './store/db'
import { getSettings } from './store/settings'

document.documentElement.lang = getSettings().lang

// Password gate is switched off in src/config.ts until the owner turns it back on.
// The unsubscribe page (/u/…) is for email recipients and is never behind the gate.
const isPublicPage = location.pathname.startsWith('/u/')
// The gate's code is downloaded only while the gate is switched on.
const PasswordGate = lazy(() => import('./components/PasswordGate').then((m) => ({ default: m.PasswordGate })))
const Gate = PASSWORD_GATE_ENABLED && !isPublicPage ? PasswordGate : Fragment

// Load saved data and decrypt the stored API key before the first render.
// Whether the server holds the AI key is asked in the background; it never delays the first screen.
void initServerAI()
void Promise.all([initDB(), initVault()]).then(() =>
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
