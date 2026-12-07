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
import { OutreachPage } from './outreach/OutreachPage'
import { OutreachClientPage } from './outreach/OutreachClientPage'
import { OutreachLeadsPage } from './outreach/OutreachLeadsPage'
import { OutreachProductsPage } from './outreach/OutreachProductsPage'
import { OutreachTemplatesPage } from './outreach/OutreachTemplatesPage'
import { OutreachTemplateEditor } from './outreach/OutreachTemplateEditor'
import { OutreachShell } from './outreach/OutreachShell'
import { UnsubscribePage } from './outreach/UnsubscribePage'
import { OutreachCampaignsPage } from './outreach/OutreachCampaignsPage'
import { OutreachCampaignPage } from './outreach/OutreachCampaignPage'
import { OutreachSuppressionsPage } from './outreach/OutreachSuppressionsPage'
import { OutreachDashboardPage } from './outreach/OutreachDashboardPage'

export default function App() {
  return (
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
  )
}
