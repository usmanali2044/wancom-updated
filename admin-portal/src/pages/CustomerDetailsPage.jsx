import { useState } from 'react';
import { useAuthStore } from '../stores/authStore.js';
import { canChangeSubscriberStatus } from '../lib/access.js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { CityLabel } from '../components/CityMark.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';

function NetworkProvisioning({ customer, onSaved }) {
  const [password, setPassword] = useState('');
  const [staticIp, setStaticIp] = useState(customer.radiusProfile?.staticIp || '');
  const [mac, setMac] = useState(customer.radiusProfile?.mac || '');
  const mutation = useMutation({
    mutationFn: () => api.patch(`/customers/${customer.id}/network`, { password, staticIp: staticIp.trim(), mac: mac.trim() }),
    onSuccess: () => {
      setPassword('');
      onSaved();
    },
  });

  return <form onSubmit={(event) => { event.preventDefault(); mutation.mutate(); }}>
    <h2>PPPoE provisioning</h2>
    <p className="muted">The PPPoE username is {customer.radiusUsername ?? customer.username}.</p>
    <div className="form-grid">
      <label>PPPoE password<input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="new-password" minLength={12} maxLength={72} required/></label>
      <label>Static IPv4<input value={staticIp} onChange={(event) => setStaticIp(event.target.value)}/></label>
      <label>Device MAC<input value={mac} onChange={(event) => setMac(event.target.value)}/></label>
    </div>
    {mutation.isError ? <p role="alert">{mutation.error.response?.data?.message || 'Network settings could not be saved.'}</p> : null}
    {mutation.isSuccess ? <p role="status">PPPoE settings saved.</p> : null}
    <button className="primary" disabled={mutation.isPending}>Save PPPoE settings</button>
  </form>;
}

export function CustomerDetailsPage() {
  const { id } = useParams();
  const operator = useAuthStore((session) => session.staff);
  const override = operator?.permissions?.find((permission) => permission.resource === 'noc' && permission.action === 'manage');
  const canProvision = override?.isGranted ?? ['super_admin', 'admin', 'noc'].includes(operator?.role); const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['customer', id], queryFn: async () => (await api.get(`/customers/${id}`)).data });
  const dealers = useQuery({
    queryKey: ['dealers-lookup'],
    enabled: Boolean(query.data?.dealerId),
    queryFn: async () => (await api.get('/dealers')).data,
    retry: false,
  });
  const staff = useQuery({
    queryKey: ['staff-lookup'],
    enabled: Boolean(query.data?.dealerId),
    queryFn: async () => (await api.get('/staff')).data,
    retry: false,
  });
  const billingSummary = useQuery({
    queryKey: ['customer-billing-summary', id],
    queryFn: async () => (await api.get(`/billing/customers/${id}/summary`)).data,
    retry: false,
  });
  const billingHistory = useQuery({
    queryKey: ['customer-billing-history', id],
    queryFn: async () => (await api.get(`/billing/customers/${id}/history`)).data,
    retry: false,
  });
  const mutation = useMutation({ mutationFn: (status) => api.patch(`/customers/${id}/status`, { status, reason: 'admin_portal' }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['customer', id] }) });
  if (query.isLoading) return <LoadingState/>; if (query.error) return <ErrorState error={query.error}/>;
  const customer = query.data; const pkg = customer.package;
  const live = billingSummary.data;
  const billedInstallation = live?.nextInvoice?.installationTotal;
  const balance = billingSummary.isLoading ? 'Loading…' : live ? `Rs ${live.currentlyDuePkr}` : 'Unavailable';
  const credit = billingSummary.isLoading ? 'Loading…' : live ? `Rs ${live.creditBalance}` : 'Unavailable';
  const isDealerCustomer = customer.dealerId != null;
  const dealer = (dealers.data || []).find((row) => row.id === customer.dealerId);
  const branch = customer.assignment?.branch || dealer?.branches?.find((row) => row.id === customer.branchId);
  const area = customer.assignment?.area || dealer?.areas?.find((row) => row.id === customer.areaId);
  const manager = customer.assignment?.manager || (staff.data || []).find((row) => row.role === 'manager' && row.dealerId === customer.dealerId && (row.allowedBranchIds || []).map(Number).includes(Number(customer.branchId)));
  const createdMeta = (customer.history || []).find((item) => item.action === 'created')?.detail || {};
  return <>
    <Link className="back" to="/customers"><ArrowLeft size={16}/>Customers</Link>
    <PageHeader eyebrow={`Customer #${customer.id}`} title={customer.fullName} description={<>@{customer.username} · {customer.city ? <CityLabel city={customer.city} size={16} /> : 'No city assigned'}</>} actions={canChangeSubscriberStatus(operator) && <select aria-label="Change service status" value={customer.status} disabled={mutation.isPending} onChange={(event) => mutation.mutate(event.target.value)}><option value="active">Active</option><option value="expired">Expired</option><option value="suspended">Suspended</option></select>}/>
    {mutation.isError && <p role="alert" className="form-error">{mutation.error.response?.data?.message || 'Could not update service status.'}</p>}
    <nav className="customer-section-nav" aria-label="Customer record sections">
      <a href="#account">Account</a><a href="#billing">Billing</a><a href={isDealerCustomer ? "#network" : "#assignment"}>{isDealerCustomer ? 'Network' : 'Branch and area'}</a>
    </nav>
    <div id="account" className="detail-grid">
      <section className="panel"><span className="eyebrow">Account and package</span><dl>
        <dt>Service status</dt><dd><StatusBadge value={customer.status}/></dd><dt>Open balance</dt><dd>{balance}</dd>
        <dt>Mbps package</dt><dd>{pkg ? `${Math.round(pkg.downloadKbps / 1024)} Mbps · ${pkg.name}` : 'Unassigned'}</dd><dt>Speed</dt><dd>{pkg ? `${Math.round(pkg.downloadKbps / 1024)} / ${Math.round(pkg.uploadKbps / 1024)} Mbps` : '—'}</dd>
        <dt>Monthly price</dt><dd>{pkg ? `Rs ${pkg.pricePkr}` : '—'}</dd>
        <dt>Discount</dt><dd>{customer.activeDiscount?.name || 'None'}</dd><dt>Expires</dt><dd>{customer.expiresAt ? new Date(customer.expiresAt).toLocaleDateString() : '—'}</dd>
      </dl></section>
      <section className="panel"><span className="eyebrow">Complete customer record</span><dl><dt>Phone</dt><dd>{customer.phone || '—'}</dd><dt>Email</dt><dd>{customer.email || '—'}</dd><dt>CNIC</dt><dd>{customer.cnic || '—'}</dd><dt>Address</dt><dd>{customer.address || '—'}</dd><dt>Online</dt><dd>{customer.isOnline ? 'Yes' : 'No'}</dd></dl></section>
    </div>
    <section id={isDealerCustomer ? "network" : "assignment"} className="panel" style={{ marginBottom: 18 }}>
      <span className="eyebrow">{isDealerCustomer ? 'Network and manager assignment' : 'WANCOM branch assignment'}</span>
      <h2>Where this subscriber is placed</h2>
      <dl>
        <dt>City manager</dt><dd>{createdMeta.managerName || manager?.name || '—'}{manager?.username ? ` (@${manager.username})` : ''}</dd>
        {isDealerCustomer && <><dt>Dealer</dt><dd>{dealer?.businessName || customer.dealerId || '—'}</dd></>}
        <dt>Branch</dt><dd>{branch?.name || customer.branchId || '—'}</dd>
        <dt>Area</dt><dd>{area?.name || customer.areaId || '—'}</dd>
        {isDealerCustomer && <><dt>PPPoE session</dt><dd><StatusBadge value={customer.isOnline ? 'online' : 'offline'}/></dd>
        <dt>NAS IP</dt><dd>{customer.nasIp || '—'}</dd>
        <dt>Framed IP</dt><dd>{customer.framedIp || '—'}</dd>
        <dt>Devices</dt><dd>{customer.devices?.length ? customer.devices.map((d) => `${d.deviceType} ${d.serial || ''}`).join(', ') : 'None yet'}</dd></>}
      </dl>
      {isDealerCustomer && canProvision ? <NetworkProvisioning key={customer.id} customer={customer} onSaved={() => queryClient.invalidateQueries({ queryKey: ['customer', id] })}/> : null}
    </section>
    <section id="billing" className="panel" style={{ marginBottom: 18 }}><span className="eyebrow">Billing summary</span><h2>Current and next invoice</h2><div className="billing-grid"><div><small>Package price</small><strong>Rs {customer.billing?.packageMonthlyPkr ?? 0}</strong></div><div><small>Package discount</small><strong>− Rs {customer.billing?.discountPkr ?? 0}</strong></div><div><small>Package after discount</small><strong>Rs {customer.billing?.netPackagePkr ?? 0}</strong></div><div><small>Active add-ons</small><strong>Rs {customer.billing?.addOnsMonthlyPkr ?? 0}</strong></div><div><small>Installation on next open invoice</small><strong>{billedInstallation == null ? '—' : `Rs ${billedInstallation}`}</strong></div><div className="billing-total"><small>Next monthly bill</small><strong>Rs {customer.billing?.nextInvoicePkr ?? 0}</strong></div></div>{customer.billing?.addOns?.length ? <div className="bill-lines">{customer.billing.addOns.map((addon) => <span key={addon.code}>{addon.name}: <strong>Rs {addon.monthlyPkr}</strong></span>)}</div> : <p className="muted">No active add-on charges.</p>}<p className="muted">Currently due <strong>{balance}</strong> · Credit balance <strong>{credit}</strong></p></section>
    <section className="panel" style={{ marginBottom: 18 }}>
      <span className="eyebrow">Billing service</span>
      <h2>Invoice and payment history</h2>
      {billingHistory.isLoading ? <p className="muted">Loading billing history…</p> : null}
      {billingHistory.error ? <p className="muted">Billing history unavailable right now.</p> : null}
      {billingHistory.data ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Invoice</th><th>Total</th><th>Balance</th><th>Status</th><th>Due</th></tr></thead>
            <tbody>
              {(billingHistory.data.invoices || []).slice(0, 8).map((inv) => (
                <tr key={inv.id}>
                  <td><Link to={`/billing/invoices/${inv.id}`}>{inv.invoiceNumber}</Link></td>
                  <td>Rs {inv.total}</td>
                  <td>Rs {inv.balanceDue}</td>
                  <td><StatusBadge value={inv.status} /></td>
                  <td>{new Date(inv.dueAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!billingHistory.data.invoices?.length && <div className="table-footer">No invoices yet for this customer.</div>}
        </div>
      ) : null}
      {billingHistory.data?.serviceActions?.length ? (
        <div style={{ marginTop: 16 }}>
          <h2>Service status changes from billing</h2>
          <div className="timeline">
            {billingHistory.data.serviceActions.slice(0, 8).map((action) => (
              <article key={action.id}>
                <i />
                <div>
                  <strong>{action.action} · {action.status}</strong>
                  <small>{action.reason} · {new Date(action.createdAt).toLocaleString()}</small>
                </div>
              </article>
            ))}
          </div>
        </div>
      ) : null}
    </section>
    <div className="detail-grid" style={{ marginBottom: 18 }}>
      <section className="panel"><span className="eyebrow">Additional services</span><h2>Assigned add-ons</h2>{customer.addons.length ? customer.addons.map((addon) => <article key={addon.id} style={{ marginBottom: 12 }}><strong>{addon.addonType.name}</strong><div><StatusBadge value={addon.status}/></div></article>) : <p className="muted">No add-ons assigned.</p>}</section>
      <section className="panel"><span className="eyebrow">Service utilization</span><h2>Usage details</h2>{customer.usage.length ? customer.usage.map((usage) => <article key={usage.id}><strong>{new Date(usage.usageDate).toLocaleDateString()}</strong><p className="muted">Download {Number(usage.downloadMb / 1024).toFixed(2)} GB · Upload {Number(usage.uploadMb / 1024).toFixed(2)} GB</p></article>) : <p className="muted">No usage has been recorded.</p>}</section>
    </div>
    <section className="panel" style={{ marginBottom: 18 }}><span className="eyebrow">Requests</span><h2>Package and add-on requests</h2><div className="table-wrap"><table><thead><tr><th>Type</th><th>Current service</th><th>Requested service</th><th>Expected monthly charge</th><th>Installation</th><th>Status</th><th>Requested</th></tr></thead><tbody>{customer.serviceRequests.map((request) => <tr key={request.id}><td>{request.type}</td><td>{request.currentPackage?.name || '—'}</td><td>{request.requestedPackage?.name || request.addonType?.name || request.currentPackage?.name || '—'}</td><td>Rs {request.type === 'addon' ? Number(request.addonType?.pricePkr ?? 0) : Number(request.requestedPackage?.pricePkr ?? request.currentPackage?.pricePkr ?? 0)}</td><td>Rs 0</td><td><StatusBadge value={request.status}/></td><td>{new Date(request.requestedAt).toLocaleString()}</td></tr>)}</tbody></table>{!customer.serviceRequests.length && <div className="table-footer">No service requests.</div>}</div></section>
    <section className="panel"><span className="eyebrow">Customer history</span><h2>Account activity</h2><div className="timeline">{customer.history.length ? customer.history.map((item) => <article key={item.id}><i/><div><strong>{item.action.replaceAll('_', ' ')}</strong><small>{new Date(item.createdAt).toLocaleString()}</small></div></article>) : <p>No history recorded.</p>}</div></section>
  </>;
}
