import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { CompaniesPage } from './pages/CompaniesPage'
import { CompanyPage } from './pages/CompanyPage'
import { PeoplePage } from './pages/PeoplePage'
import { PersonPage } from './pages/PersonPage'
import { TasksPage } from './pages/TasksPage'
import { KnowledgePage } from './pages/KnowledgePage'
import { InboxPage } from './pages/InboxPage'
import { LeadsPage } from './pages/LeadsPage'
import { SimapPage } from './pages/SimapPage'
import { SettingsPage } from './pages/SettingsPage'

// Outreach screens load on demand (own chunks): the CRM starts faster.
const OutreachPage = lazy(() => import('./outreach/OutreachPage').then((m) => ({ default: m.OutreachPage })))
const OutreachClientPage = lazy(() => import('./outreach/OutreachClientPage').then((m) => ({ default: m.OutreachClientPage })))
const OutreachLeadsPage = lazy(() => import('./outreach/OutreachLeadsPage').then((m) => ({ default: m.OutreachLeadsPage })))
const OutreachProductsPage = lazy(() => import('./outreach/OutreachProductsPage').then((m) => ({ default: m.OutreachProductsPage })))
const OutreachTemplatesPage = lazy(() => import('./outreach/OutreachTemplatesPage').then((m) => ({ default: m.OutreachTemplatesPage })))
const OutreachTemplateEditor = lazy(() => import('./outreach/OutreachTemplateEditor').then((m) => ({ default: m.OutreachTemplateEditor })))
const OutreachShell = lazy(() => import('./outreach/OutreachShell').then((m) => ({ default: m.OutreachShell })))
const UnsubscribePage = lazy(() => import('./outreach/UnsubscribePage').then((m) => ({ default: m.UnsubscribePage })))
const OutreachCampaignsPage = lazy(() => import('./outreach/OutreachCampaignsPage').then((m) => ({ default: m.OutreachCampaignsPage })))
const OutreachCampaignPage = lazy(() => import('./outreach/OutreachCampaignPage').then((m) => ({ default: m.OutreachCampaignPage })))
const OutreachSuppressionsPage = lazy(() => import('./outreach/OutreachSuppressionsPage').then((m) => ({ default: m.OutreachSuppressionsPage })))
const OutreachDashboardPage = lazy(() => import('./outreach/OutreachDashboardPage').then((m) => ({ default: m.OutreachDashboardPage })))

export default function App() {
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
