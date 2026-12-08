import { Suspense, useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { CompaniesPage } from './pages/CompaniesPage'
import { lazyPage, preloadWhenIdle } from './lib/lazyPage'

// The start page (companies) is in the main bundle; every other screen loads on demand in its own chunk.
const CompanyPage = lazyPage(() => import('./pages/CompanyPage'), 'CompanyPage')
const PeoplePage = lazyPage(() => import('./pages/PeoplePage'), 'PeoplePage')
const PersonPage = lazyPage(() => import('./pages/PersonPage'), 'PersonPage')
const TasksPage = lazyPage(() => import('./pages/TasksPage'), 'TasksPage')
const KnowledgePage = lazyPage(() => import('./pages/KnowledgePage'), 'KnowledgePage')
const InboxPage = lazyPage(() => import('./pages/InboxPage'), 'InboxPage')
const LeadsPage = lazyPage(() => import('./pages/LeadsPage'), 'LeadsPage')
const SimapPage = lazyPage(() => import('./pages/SimapPage'), 'SimapPage')
const SettingsPage = lazyPage(() => import('./pages/SettingsPage'), 'SettingsPage')

// Outreach screens load on demand (own chunks): the CRM starts faster.
const OutreachPage = lazyPage(() => import('./outreach/OutreachPage'), 'OutreachPage')
const OutreachClientPage = lazyPage(() => import('./outreach/OutreachClientPage'), 'OutreachClientPage')
const OutreachLeadsPage = lazyPage(() => import('./outreach/OutreachLeadsPage'), 'OutreachLeadsPage')
const OutreachProductsPage = lazyPage(() => import('./outreach/OutreachProductsPage'), 'OutreachProductsPage')
const OutreachTemplatesPage = lazyPage(() => import('./outreach/OutreachTemplatesPage'), 'OutreachTemplatesPage')
const OutreachTemplateEditor = lazyPage(() => import('./outreach/OutreachTemplateEditor'), 'OutreachTemplateEditor')
const OutreachShell = lazyPage(() => import('./outreach/OutreachShell'), 'OutreachShell')
const UnsubscribePage = lazyPage(() => import('./outreach/UnsubscribePage'), 'UnsubscribePage')
const OutreachCampaignsPage = lazyPage(() => import('./outreach/OutreachCampaignsPage'), 'OutreachCampaignsPage')
const OutreachCampaignPage = lazyPage(() => import('./outreach/OutreachCampaignPage'), 'OutreachCampaignPage')
const OutreachSuppressionsPage = lazyPage(() => import('./outreach/OutreachSuppressionsPage'), 'OutreachSuppressionsPage')
const OutreachDashboardPage = lazyPage(() => import('./outreach/OutreachDashboardPage'), 'OutreachDashboardPage')

// After the first screen is up, fetch the other screens' code in the background:
// opening them later (or going back to them) then shows them without a blank moment.
const crmPages = [CompanyPage, PeoplePage, PersonPage, TasksPage, KnowledgePage, InboxPage, LeadsPage, SettingsPage, SimapPage]
const outreachPages = [
  OutreachShell, OutreachPage, OutreachClientPage, OutreachLeadsPage, OutreachProductsPage, OutreachTemplatesPage,
  OutreachTemplateEditor, OutreachCampaignsPage, OutreachCampaignPage, OutreachSuppressionsPage, OutreachDashboardPage,
]

// Opened straight on an Outreach address (link, refresh): fetch the frame, its screens and the database
// connection at once, instead of one after another (frame → database library → screen).
if (location.pathname.startsWith('/outreach')) {
  outreachPages.forEach((p) => p.preload())
  void import('./outreach/backend/supabase').then((m) => m.getSupabase()).catch(() => undefined)
}

export default function App() {
  useEffect(() => {
    // recipients opening an unsubscribe link need nothing else
    if (!location.pathname.startsWith('/u/')) preloadWhenIdle([...crmPages, ...outreachPages])
  }, [])
  return (
    <Suspense fallback={<div className="empty" />}>
    <Routes>
      {/* Public page for email recipients: no CRM navigation. */}
      <Route path="u/:token" element={<UnsubscribePage />} />
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/companies" replace />} />
        <Route path="companies" element={<CompaniesPage />} />
        <Route path="companies/:id" element={<CompanyPage />} />
        <Route path="people" element={<PeoplePage />} />
        <Route path="people/:id" element={<PersonPage />} />
        <Route path="tasks" element={<TasksPage />} />
        <Route path="knowledge/*" element={<KnowledgePage />} />
        <Route path="inbox" element={<InboxPage />} />
        <Route path="inbox/:id" element={<InboxPage />} />
        <Route path="leads" element={<LeadsPage />} />
        <Route path="simap" element={<SimapPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="outreach" element={<OutreachShell />}>
          <Route index element={<OutreachPage />} />
          <Route path="dashboard" element={<OutreachDashboardPage />} />
          <Route path="clients/:id" element={<OutreachClientPage />} />
          <Route path="clients/:id/leads" element={<OutreachLeadsPage />} />
          <Route path="clients/:id/products" element={<OutreachProductsPage />} />
          <Route path="clients/:id/templates" element={<OutreachTemplatesPage />} />
          <Route path="clients/:id/templates/:tid" element={<OutreachTemplateEditor />} />
          <Route path="clients/:id/campaigns" element={<OutreachCampaignsPage />} />
          <Route path="clients/:id/campaigns/:cid" element={<OutreachCampaignPage />} />
          <Route path="clients/:id/suppressions" element={<OutreachSuppressionsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/companies" replace />} />
      </Route>
    </Routes>
    </Suspense>
  )
}
