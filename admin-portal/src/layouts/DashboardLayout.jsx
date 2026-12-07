import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ChevronRight, LogOut, Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { useAuthStore } from '../stores/authStore.js';
import { signOut } from '../lib/api.js';
import { ThemeToggle } from '../components/ThemeToggle.jsx';
import { PortalIcon } from '../components/PortalIcon.jsx';
import { canAccess, isDealerRole } from '../lib/access.js';

const desktopNavQuery = '(min-width: 761px)';

const staffNavigation = [
  ['Subscribers', [
    ['/dashboard', 'Subscriber Analytics', 'overview', 'dashboard'],
    ['/customers', 'Customers', 'customers', 'customers'],
    ['/connection-requests', 'New connections', 'connections', 'connectionRequests'],
    ['/connection-shifts', 'Connection shift requests', 'connections', 'connectionShifts'],
    ['/area-service-status', 'Area service status', 'connections', 'fieldService'],
    ['/service-requests', 'Service requests', 'requests', 'serviceRequests'],
    ['/package-engine', 'Packages & add-ons', 'packages', 'packages'],
  ]],
  ['Billing', [
    ['/billing', 'Billing overview', 'billing', 'billing'],
    ['/billing/invoices', 'Invoices', 'invoices', 'billing'],
    ['/billing/payments', 'Payments', 'payments', 'billing'],
    ['/billing/branches', 'Branch billing', 'branch', 'branchBilling'],
    ['/billing/reports', 'Billing reports', 'reports', 'billingReports'],
  ]],
  ['Network and support', [
    ['/ddos-detection', 'DDoS detection', 'audit', 'ddosDetection'],
    ['http://localhost:13000/', 'OLT panel', 'olt', 'noc'],
    ['/feedback', 'Feedback', 'feedback', 'feedback'],
  ]],
  ['Administration', [
    ['/dealers', 'Dealers', 'dealers', 'dealers'],
    ['/managers', 'Managers', 'managers', 'managers'],
    ['/staff', 'Staff users', 'staff', 'staff'],
    ['/technician-jobs', 'Technician jobs', 'technician', 'technicianJobs'],
    ['/locations', 'Locations', 'locations', 'locations'],
    ['/system-config', 'System config', 'settings', 'systemConfig'],
    ['/audit-logs', 'Audit logs', 'audit', 'audit'],
  ]],
];

const dealerNavigation = [['Dealer account', [['/dealer/dashboard', 'Bandwidth and bills', 'billing', 'dashboard']]]];

export function DashboardLayout() {
  const staff = useAuthStore((state) => state.staff);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [navOpen, setNavOpen] = useState(() => window.matchMedia(desktopNavQuery).matches);
  const [desktopNav, setDesktopNav] = useState(() => window.matchMedia(desktopNavQuery).matches);
  const [leaving, setLeaving] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const dealerPortal = isDealerRole(staff?.role);
  const fieldPortal = staff?.role === 'technician';
  const home = fieldPortal ? '/technician-jobs' : dealerPortal ? '/dealer/dashboard' : '/dashboard';
  const portal = fieldPortal ? 'Technician portal' : dealerPortal ? 'Dealer portal' : staff?.role === 'manager' ? 'Branch portal' : 'Staff portal';
  const hasPerformanceDashboard = canAccess(staff?.role, 'companyDashboard');
  const groups = (fieldPortal ? [['Field operations', [['/technician-jobs', 'My jobs', 'technician', 'technicianJobs'], ['/technician-profile', 'My profile', 'staff', 'technicianProfile']]]] : dealerPortal ? dealerNavigation : staffNavigation)
    .map(([name, links]) => [name, hasPerformanceDashboard && name === 'Subscribers'
      ? [['/dashboard', 'Dashboard', 'reports', 'companyDashboard'], ['/overview', 'Subscriber Analytics', 'overview', 'dashboard'], ...links.slice(1)]
      : links])
    .map(([name, links]) => [name, links.filter(([, , , area]) => canAccess(staff?.role, area) && !(area === 'staff' && staff?.role === 'manager' && staff.dealerId))])
    .filter(([, links]) => links.length);
  const activePage = groups.flatMap(([, links]) => links)
    .filter(([path]) => pathname === path || pathname.startsWith(`${path}/`))
    .sort(([a], [b]) => b.length - a.length)[0];

  useEffect(() => {
    const query = window.matchMedia(desktopNavQuery);
    const sync = () => setDesktopNav(query.matches);
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  function closeNavOnMobile() {
    if (!window.matchMedia(desktopNavQuery).matches) setNavOpen(false);
  }

  async function logout() {
    setLeaving(true);
    setLogoutError(false);
    try {
      await signOut();
      navigate(dealerPortal ? '/dealer/login' : '/login', { replace: true });
    } catch {
      setLogoutError(true);
    } finally {
      setLeaving(false);
    }
  }

  return <div className="workspace-shell" data-nav={navOpen ? 'open' : 'closed'}>
    <a className="workspace-skip" href="#workspace-content">Skip to content</a>
    <aside className="sidebar" inert={!navOpen && desktopNav ? true : undefined}>
      <div className="sidebar-panel">
        <header className="workspace-sidebar-header">
          <Link className="workspace-brand" to={home} onClick={closeNavOnMobile}>
            <img src="/assets/wancom-logo.png" alt="WANCOM Pvt. Ltd."/>
          </Link>
          <button className="workspace-nav-close" type="button" onClick={() => setNavOpen(false)} aria-label="Close navigation">
            <PanelLeftClose size={18} aria-hidden="true"/>
          </button>
          <button className="workspace-menu-toggle" type="button" aria-expanded={navOpen} aria-controls="workspace-navigation"
            onClick={() => setNavOpen((open) => !open)}>
            {navOpen ? <X size={18}/> : <Menu size={18}/>} Menu
          </button>
        </header>
        <div className="workspace-drawer" id="workspace-navigation" data-open={navOpen} inert={!navOpen && !desktopNav ? true : undefined}>
          <div className="workspace-drawer-inner">
            <nav aria-label="WANCOM portal" className="workspace-nav">
              {groups.map(([group, links]) => (
                <section key={group} aria-label={group}>
                  <p>{group}</p>
                  {links.map(([path, label, Icon]) => (
                    <NavLink key={path} to={path} reloadDocument={path.startsWith('http://')} aria-label={label} end={path === '/billing' || path.endsWith('/dashboard')}
                      onClick={closeNavOnMobile}>
                      <span className="workspace-nav-icon" aria-hidden="true"><PortalIcon name={Icon} size={20}/></span>
                      <span>{label}</span>
                    </NavLink>
                  ))}
                </section>
              ))}
            </nav>
            <div className="sidebar-tools">
              <div className="profile-card">
                <span className="avatar" aria-hidden="true">{staff?.name?.[0]}</span>
                <div><strong>{staff?.name}</strong><small>{staff?.role?.replaceAll('_', ' ')}</small></div>
                <button type="button" title="Sign out" aria-label="Sign out" onClick={logout} disabled={leaving}><LogOut size={18}/></button>
              </div>
              {logoutError && <p className="workspace-logout-error" role="alert">Could not sign out. Try again.</p>}
            </div>
          </div>
        </div>
      </div>
    </aside>
    <div className="workspace-frame">
      <header className="workspace-topbar">
        <div className="workspace-topbar-start">
          <button className="workspace-nav-open" type="button" onClick={() => setNavOpen(true)} aria-label="Open navigation">
            <PanelLeftOpen size={18} aria-hidden="true"/>
          </button>
          <nav aria-label="Current section" className="workspace-location">
            <Link to={home}>{portal}</Link>
            {activePage && <><ChevronRight size={14} aria-hidden="true"/><span aria-current="page">{activePage[1]}</span></>}
          </nav>
        </div>
        <ThemeToggle compact/>
      </header>
      <main className="content" id="workspace-content" tabIndex={-1}><Outlet/></main>
    </div>
  </div>;
}
