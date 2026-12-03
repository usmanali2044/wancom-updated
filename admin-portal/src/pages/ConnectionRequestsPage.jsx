import { CnicInput } from '../components/CnicInput.jsx';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Circle, Dot } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { CoverageMap, pinFromFields } from '../components/CoverageMap.jsx';
import { ConnectionCoverageNotice } from '../components/ConnectionCoverageNotice.jsx';
import { useAuthStore } from '../stores/authStore.js';
import { FilterBar } from '../components/FilterBar.jsx';
import { OpsLedger } from '../components/OpsLedger.jsx';
import { formatCount } from './opsModel.js';

function stage(row) {
  if (row.status === 'submitted') return 'Pending branch review';
  if (row.status === 'rejected') return 'Rejected';
  if (row.activatedAt) return row.customer?.status === 'active' ? 'Active' : 'Activated';
  if (row.initialInvoiceId) return 'Awaiting full payment';
  if (!row.installedAt) return 'Awaiting installation';
  if (!row.customer?.radiusProfile) return 'Awaiting PPPoE provisioning';
  return 'Ready for upfront invoice';
}

const formatMoney = (value) => `PKR ${Number(value).toLocaleString('en-PK')}`;
const stepTime = new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi' });
const views = { approval: 'Pending approvals', payment: 'Awaiting upfront payment' };

function RequestTimeline({ row }) {
  const steps = [
    ['Application received', true, row.createdAt],
    ['Approved', row.status === 'approved', row.reviewedAt],
    ['Installation complete', Boolean(row.installedAt), row.installedAt],
    ['PPPoE configured', Boolean(row.customer?.radiusProfile)],
    ['Upfront invoice issued', Boolean(row.initialInvoiceId)],
    ['Paid & activated', Boolean(row.activatedAt), row.activatedAt],
  ];
  if (row.status === 'rejected') steps.splice(1, steps.length, ['Rejected', true, row.reviewedAt]);
  const next = steps.findIndex(([, complete]) => !complete);
  return <ol className="request-timeline" aria-label="Connection application progress">
    {steps.map(([label, complete, time], index) => {
      const Icon = complete ? Check : next === index ? Dot : Circle;
      return <li key={label} data-stage={complete ? 'complete' : next === index ? 'current' : 'pending'}
        aria-current={next === index ? 'step' : undefined}>
        <span className="request-step-icon"><Icon size={15} aria-hidden="true"/></span>
        <span>{label}{complete && time ? <time dateTime={time}>{stepTime.format(new Date(time))}</time> : null}</span>
      </li>;
    })}
  </ol>;
}

function RequestActions({ row }) {
  const cache = useQueryClient();
  const [cnic, setCnic] = useState('');
  const [staffNote, setStaffNote] = useState('');
  const [password, setPassword] = useState('');
  const [staticIp, setStaticIp] = useState('');
  const [mac, setMac] = useState('');
  const mutation = useMutation({
    mutationFn: async ({ action, body }) => (await api.post(`/connections/${row.id}/${action}`, body ?? {})).data,
    onSuccess: (_data, variables) => {
      setPassword('');
      if (variables.action === 'review') setCnic('');
      return Promise.all(['connection-requests', 'connection-summary', 'dashboard', 'billing-invoices', 'billing-dashboard', 'customer-billing-summary', 'customer-billing-history'].map((key) => cache.invalidateQueries({ queryKey: [key] })));
    },
  });

  return <>
    {row.status === 'submitted' ? <form onSubmit={(e) => {
      e.preventDefault();
      mutation.mutate({ action: 'review', body: { decision: 'approved', cnic, staffNote } });
    }}>
      <div className="form-grid">
        <label>Verified CNIC<CnicInput value={cnic} onChange={setCnic} required/></label>
        <label>Internal note<input value={staffNote} onChange={(e) => setStaffNote(e.target.value)} maxLength={400}/></label>
      </div>
      <div style={{ display: 'flex', gap: 8, paddingTop: 12 }}>
        <button className="primary" disabled={mutation.isPending}>Approve</button>
        <button type="button" className="secondary" disabled={mutation.isPending} onClick={() => mutation.mutate({ action: 'review', body: { decision: 'rejected', staffNote } })}>Reject</button>
      </div>
    </form> : null}
    {row.status === 'approved' && !row.installedAt ? <button className="primary" disabled={mutation.isPending} onClick={() => mutation.mutate({ action: 'install' })}>Mark installation complete</button> : null}
    {row.installedAt && row.customer && !row.customer.hasAppPassword ? <button type="button" className="secondary"
      disabled={mutation.isPending} onClick={() => mutation.mutate({ action: 'resend-setup' })}>Resend setup link</button> : null}
    {mutation.data?.setupMailSent === true ? <p role="status">Welcome email and password setup link sent.</p> : null}
    {mutation.data?.setupMailSent === false ? <p role="status">Installation is saved. Email delivery failed. Use Resend setup link to retry.</p> : null}
    {row.installedAt && !row.customer?.radiusProfile ? <form onSubmit={(e) => {
      e.preventDefault();
      mutation.mutate({ action: 'provision', body: { password, staticIp, mac } });
    }}>
      <div className="form-grid">
        <label>PPPoE password<input type="password" autoComplete="new-password" minLength={12} maxLength={72} required value={password} onChange={(e) => setPassword(e.target.value)}/></label>
        <label>Static IPv4 (optional)<input value={staticIp} onChange={(e) => setStaticIp(e.target.value)}/></label>
        <label>Device MAC (optional)<input value={mac} onChange={(e) => setMac(e.target.value)}/></label>
      </div>
      <button className="primary" disabled={mutation.isPending} style={{ marginTop: 12 }}>Save PPPoE settings</button>
    </form> : null}
    {row.installedAt && row.customer?.radiusProfile && !row.initialInvoiceId ? <button className="primary" disabled={mutation.isPending} onClick={() => mutation.mutate({ action: 'invoice' })}>Issue upfront invoice</button> : null}
    {mutation.isError ? <p role="alert">{mutation.error.response?.data?.message || 'The action could not be completed.'}</p> : null}
    {mutation.data?.mailSent === false ? <p role="status">The review was saved. Email delivery failed. Contact the applicant directly.</p> : null}
  </>;
}

function InstallationPin({ row }) {
  const [open, setOpen] = useState(false);
  const pin = pinFromFields(row.latitude, row.longitude);
  if (!pin) return null;
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>View installation pin</summary>
    <p>{pin.latitude.toFixed(6)}, {pin.longitude.toFixed(6)}</p>
    {open ? <CoverageMap center={[pin.latitude, pin.longitude]} pin={pin} label="Applicant installation pin"/> : null}
  </details>;
}

export function ConnectionRequestsPage() {
  const staffId = useAuthStore((state) => state.staff.id);
  const staffRole = useAuthStore((state) => state.staff.role);
  const [search, setSearch] = useSearchParams();
  const requestedView = search.get('view');
  const view = Object.hasOwn(views, requestedView) ? requestedView : '';
  const results = useQuery({
    queryKey: ['connection-requests', staffId, view],
    queryFn: async () => (await api.get('/connections', { params: { view: view || undefined } })).data,
    refetchInterval: 15000,
  });

  const rows = results.data || [];
  const review = rows.filter((row) => row.status === 'submitted').length;
  const payment = rows.filter((row) => row.status === 'approved' && row.initialInvoiceId && !row.activatedAt).length;
  const install = rows.filter((row) => row.status === 'approved' && !row.installedAt && !row.activatedAt).length;

  return <>
    <PageHeader title="Connection requests" description="Review applications and follow each connection through installation and activation."/>
    {['super_admin', 'admin'].includes(staffRole) && <ConnectionCoverageNotice/>}
    {results.isSuccess && !view && <OpsLedger tiles={[
      { id: 'all', label: 'Requests', value: formatCount(rows.length), baseline: 'in scope' },
      { id: 'approval', label: 'Pending review', value: formatCount(review), problem: review > 0, hint: 'Submitted applications waiting for a branch decision', onSelect: () => setSearch({ view: 'approval' }) },
      { id: 'payment', label: 'Awaiting payment', value: formatCount(payment), problem: payment > 0, hint: 'Approved connections with an unpaid upfront invoice', onSelect: () => setSearch({ view: 'payment' }) },
      { id: 'install', label: 'Awaiting installation', value: formatCount(install), problem: install > 0, hint: 'Approved connections with no installation time' },
    ]}/>}
    {results.isSuccess && view && <OpsLedger tiles={[{ id: 'queue', label: views[view], value: formatCount(rows.length), baseline: 'in this queue', problem: rows.length > 0 }]}/>}
    <FilterBar groups={[
      { label: 'Stage', value: view, onChange: (next) => setSearch(next ? { view: next } : {}), options: [{ value: '', label: 'All' }, ...Object.entries(views).map(([id, label]) => ({ value: id, label }))] },
    ]}/>
    {results.isPending ? <LoadingState/> : null}
    {results.isError ? <ErrorState error={results.error}/> : null}
    {results.isSuccess && !results.data.length ? <section className="panel">{view ? 'No requests at this stage.' : 'No connection requests yet.'}</section> : null}
    {results.data?.map((row) => <section className="panel request-card" key={row.id}>
      <div className="request-card-header"><div><h2>{row.fullName}</h2><p>{row.areaName}, {row.city}</p></div>
        <strong className="request-status" data-status={row.activatedAt ? 'active' : row.status}>{stage(row)}</strong></div>
      <RequestTimeline row={row}/>
      <dl className="request-details">
        <dt>Reference</dt><dd>{row.id}</dd>
        <dt>Contact</dt><dd>{row.email} · {row.phone}</dd>
        {row.cnic ? <><dt>Submitted CNIC</dt><dd>{row.cnic}</dd></> : null}
        <dt>Address</dt><dd>{row.address}</dd>
        {row.latitude != null && row.longitude != null ? <><dt>Location</dt><dd><InstallationPin row={row}/></dd></> : null}
        {row.notes ? <><dt>Applicant notes</dt><dd>{row.notes}</dd></> : null}
        <dt>Package</dt><dd>{row.package.name}</dd>
        {row.planPricing?.discount ? <><dt>Plan price</dt><dd>
          <del>{formatMoney(row.planPricing.pricePkr)}</del>{' · '}
          {row.planPricing.discount.type === 'percentage' ? `${row.planPricing.discount.value}% off` : `${formatMoney(row.planPricing.discount.amountPkr)} off`}
          {' · '}<strong>{formatMoney(row.planPricing.netPricePkr)}</strong>
        </dd></> : null}
        <dt>Upfront total</dt><dd>{formatMoney(row.firstInvoicePkr ?? Number(row.monthlyPricePkr) + Number(row.installationFeePkr))}</dd>
        {row.customerId ? <><dt>Customer</dt><dd><Link to={`/customers/${row.customerId}`}>{row.customer.username}</Link></dd></> : null}
        {row.initialInvoiceId ? <><dt>Invoice</dt><dd><Link to={`/billing/invoices/${row.initialInvoiceId}`}>View upfront invoice</Link></dd></> : null}
      </dl>
      <div className="request-actions"><RequestActions row={row}/></div>
    </section>)}
  </>;
}
