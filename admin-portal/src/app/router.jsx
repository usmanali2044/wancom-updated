import { FieldServicePage } from '../pages/FieldServicePage.jsx';
import { PasswordSetupPage } from '../pages/PasswordSetupPage.jsx';
import { StaffPasswordPage } from '../pages/StaffPasswordPage.jsx';
import { ConnectionHome } from '../pages/ConnectionHome.jsx';
import { ConnectionApplicationPage } from '../pages/ConnectionApplicationPage.jsx';
import { ConnectionCoveragePage } from '../pages/ConnectionCoveragePage.jsx';
import { ConnectionRequestsPage } from '../pages/ConnectionRequestsPage.jsx';
import { useEffect } from 'react';
import { Navigate, Outlet, createBrowserRouter, useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/authStore.js';
import { DashboardLayout } from '../layouts/DashboardLayout.jsx';
import { LoginPage } from '../pages/LoginPage.jsx';
import { DashboardPage } from '../pages/DashboardPage.jsx';
import { CompanyDashboardPage } from '../pages/CompanyDashboardPage.jsx';
import { CustomersPage } from '../pages/CustomersPage.jsx';
import { CustomerDetailsPage } from '../pages/CustomerDetailsPage.jsx';
import { StaffUsersPage } from '../pages/StaffUsersPage.jsx';
import { ManagersPage } from '../pages/ManagersPage.jsx';
import { LocationsPage } from '../pages/LocationsPage.jsx';
import { FeedbackPage } from '../pages/ComplaintsPage.jsx';
import { AuditLogsPage } from '../pages/AuditLogsPage.jsx';
import { PackageEnginePage } from '../pages/PackageEnginePage.jsx';
import { ServiceRequestsPage } from '../pages/ServiceRequestsPage.jsx';
import { BillingDashboardPage } from '../pages/BillingDashboardPage.jsx';
import { BillingInvoicesPage } from '../pages/BillingInvoicesPage.jsx';
import { BillingInvoiceDetailsPage } from '../pages/BillingInvoiceDetailsPage.jsx';
import { BillingPaymentsPage } from '../pages/BillingPaymentsPage.jsx';
import { BranchBillingReportPage } from '../pages/BranchBillingReportPage.jsx';
import { BillingReportsPage } from '../pages/BillingReportsPage.jsx';
import { DealersPage } from '../pages/DealersPage.jsx';
import { DealerDetailsPage } from '../pages/DealerDetailsPage.jsx';
import { DealerBandwidthPage } from '../pages/DealerBandwidthPage.jsx';
import { SystemConfigPage } from '../pages/SystemConfigPage.jsx';
import { DdosDetectionPage } from '../pages/DdosDetectionPage.jsx';
import { TechnicianProfilePage } from '../pages/TechnicianProfilePage.jsx';
import { TechnicianJobsPage } from '../pages/TechnicianJobsPage.jsx';
import { canAccess, isDealerRole } from '../lib/access.js';
import { restoreSession } from '../lib/api.js';
import { LoadingState } from '../components/LoadingState.jsx';

function SessionGate() {
  const status = useAuthStore((s) => s.status);
  useEffect(() => { void restoreSession(); }, []);
  if (status === 'checking') return <LoadingState label="Checking your session"/>;
  if (status === 'unavailable') return <main className="state-card error" role="alert">
    The sign-in service is unavailable.
    <button type="button" className="primary" onClick={restoreSession}>Try again</button>
  </main>;
  return <Outlet/>;
}

function Protected() {
  const staff = useAuthStore((s) => s.staff);
  const { pathname, search, hash } = useLocation();
  if (staff) {
    if (staff.mustChangePassword) return <StaffPasswordPage change/>;
    if (staff.role === 'technician' && !['/technician-jobs', '/technician-profile'].includes(pathname)) return <Navigate to="/technician-jobs" replace/>;
    if (pathname === '/dealer/dashboard' && !isDealerRole(staff.role)) return <Navigate to="/dashboard" replace/>;
    if (isDealerRole(staff.role) && pathname !== '/dealer/dashboard') return <Navigate to="/dealer/dashboard" replace/>;
    return <Outlet/>;
  }
  return <Navigate to={pathname.startsWith('/dealer/') ? '/dealer/login' : '/login'}
    replace state={{ returnTo: pathname + search + hash }}/>;
}
function RoleRoute({ area, areas, children }) {
  const staff = useAuthStore((s) => s.staff);
  const allowed = Array.isArray(areas) ? areas.some((item) => canAccess(staff?.role, item)) : canAccess(staff?.role, area);
  if (area === 'staff' && staff?.role === 'manager' && staff.dealerId) return <Navigate to="/dashboard" replace/>;
  return allowed ? children : <Navigate to="/dashboard" replace />;
}
const oltPanelUrl = 'http://localhost:13000/';

function OltPanelRedirect() {
  useEffect(() => {
    window.location.replace(oltPanelUrl);
  }, []);
  return <a href={oltPanelUrl}>Open OLT panel</a>;
}

function StaffHome() {
  const role = useAuthStore((s) => s.staff?.role);
  return canAccess(role, 'companyDashboard') ? <CompanyDashboardPage/> : <DashboardPage/>;
}

export const router = createBrowserRouter([
  { path: '/', element: <ConnectionHome/> },
  { path: '/set-password', element: <PasswordSetupPage/> },
  { path: '/staff-password', element: <StaffPasswordPage/> },
  { path: '/apply/:packageId?', element: <ConnectionCoveragePage/> },
  { path: '/apply/:packageId?/details', element: <ConnectionApplicationPage/> },
  { element: <SessionGate/>, children: [
  { path: '/login', element: <LoginPage/> },
  { path: '/dealer/login', element: <LoginPage dealerPortal/> },
  { element: <Protected/>, children: [{ element: <DashboardLayout/>, children: [
    { path: '/dashboard', element: <StaffHome/> },
    { path: '/overview', element: <RoleRoute area="companyDashboard"><DashboardPage/></RoleRoute> },
    { path: '/dealer/dashboard', element: <DealerBandwidthPage/> },
    { path: '/customers', element: <RoleRoute area="customers"><CustomersPage/></RoleRoute> },
    { path: '/customers/:id', element: <RoleRoute area="customers"><CustomerDetailsPage/></RoleRoute> },
    { path: '/staff', element: <RoleRoute area="staff"><StaffUsersPage/></RoleRoute> },
    { path: '/managers', element: <RoleRoute area="managers"><ManagersPage/></RoleRoute> },
    { path: '/locations', element: <RoleRoute area="locations"><LocationsPage/></RoleRoute> },
    { path: '/connection-shifts', element: <RoleRoute area="connectionShifts"><FieldServicePage key="shifts"/></RoleRoute> },
    { path: '/area-service-status', element: <RoleRoute area="fieldService"><FieldServicePage key="notices" notices/></RoleRoute> },
    { path: '/feedback', element: <RoleRoute area="feedback"><FeedbackPage/></RoleRoute> },
    { path: '/complaints', element: <Navigate to="/feedback" replace/> },
    { path: '/billing', element: <RoleRoute area="billing"><BillingDashboardPage/></RoleRoute> },
    { path: '/billing/invoices', element: <RoleRoute area="billing"><BillingInvoicesPage/></RoleRoute> },
    { path: '/billing/invoices/:id', element: <RoleRoute area="billing"><BillingInvoiceDetailsPage/></RoleRoute> },
    { path: '/billing/payments', element: <RoleRoute area="billing"><BillingPaymentsPage/></RoleRoute> },
    { path: '/billing/branches', element: <RoleRoute area="branchBilling"><BranchBillingReportPage/></RoleRoute> },
    { path: '/billing/reports', element: <RoleRoute area="billingReports"><BillingReportsPage/></RoleRoute> },
    { path: '/dealers', element: <RoleRoute area="dealers"><DealersPage/></RoleRoute> },
    { path: '/dealers/:id', element: <RoleRoute areas={['dealers', 'myDealer']}><DealerDetailsPage/></RoleRoute> },
    { path: '/ddos-detection', element: <RoleRoute area="ddosDetection"><DdosDetectionPage/></RoleRoute> },
    { path: '/noc/olt-devices', element: <RoleRoute area="noc"><OltPanelRedirect/></RoleRoute> },
    { path: '/technician-profile', element: <RoleRoute area="technicianProfile"><TechnicianProfilePage/></RoleRoute> },
    { path: '/technician-jobs', element: <RoleRoute area="technicianJobs"><TechnicianJobsPage/></RoleRoute> },
    { path: '/system-config', element: <RoleRoute area="systemConfig"><SystemConfigPage/></RoleRoute> },
    { path: '/payments', element: <Navigate to="/billing/payments" replace/> },
    { path: '/audit-logs', element: <RoleRoute area="audit"><AuditLogsPage/></RoleRoute> },
    { path: '/package-engine', element: <RoleRoute area="packages"><PackageEnginePage/></RoleRoute> },
    { path: '/connection-requests', element: <RoleRoute area="connectionRequests"><ConnectionRequestsPage/></RoleRoute> },
    { path: '/service-requests', element: <RoleRoute area="serviceRequests"><ServiceRequestsPage/></RoleRoute> },
  ]}]}, ]}, { path: '*', element: <Navigate to="/dashboard" replace/> },
]);
