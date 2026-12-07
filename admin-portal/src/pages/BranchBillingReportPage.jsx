import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, CalendarClock, CircleDollarSign, UsersRound, WifiOff } from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { api } from '../lib/api.js';
import { useAuthStore } from '../stores/authStore.js';
import './branch-billing-report.css';

const number = new Intl.NumberFormat('en-PK');
const currency = new Intl.NumberFormat('en-PK', {
  style: 'currency', currency: 'PKR', minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const reportTime = new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' });
const dayShort = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' });
const dayDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });

const detailKinds = {
  expiring: { label: 'Expiring soon', empty: 'No subscriptions expire in the next seven days.' },
  suspended: { label: 'Suspended', empty: 'No activated subscribers are suspended.' },
  overdue: { label: 'Overdue invoices', empty: 'There are no unpaid invoices past their due date.' },
};
const amount = (paisa) => currency.format(paisa / 100);
const timestamp = (value) => value ? reportTime.format(new Date(value)) : '—';

function Metric({ label, value, note, icon: Icon, tone = '' }) {
  return <div className={`branch-report-metric ${tone}`}>
    <span className="branch-report-metric-icon"><Icon size={19} aria-hidden="true"/></span>
    <div><span>{label}</span><strong>{value}</strong><small>{note}</small></div>
  </div>;
}

function ExpiryChart({ trend }) {
  const max = Math.max(1, ...trend.map(({ count }) => count));
  return <section className="branch-report-panel">
    <h2>Upcoming expiries</h2>
    <p>Active subscriptions expiring in the next seven calendar days</p>
    <ol className="branch-expiry-chart" aria-label="Subscriptions expiring each day">
      {trend.map(({ day, count }) => {
        const date = new Date(`${day}T00:00:00Z`);
        return <li key={day} aria-label={`${dayShort.format(date)}, ${dayDate.format(date)}. ${count} expiring`}>
          <div className="branch-expiry-track" aria-hidden="true">
            <span className="branch-expiry-bar" style={{ '--bar': `${count / max * 100}%` }}><span>{number.format(count)}</span></span>
          </div>
          <span aria-hidden="true">{dayShort.format(date)}<small>{dayDate.format(date)}</small></span>
        </li>;
      })}
    </ol>
  </section>;
}

function OverdueChart({ rows, onSelect, canCompare }) {
  const ranked = [...rows].sort((a, b) => b.overduePaisa - a.overduePaisa || a.name.localeCompare(b.name));
  const max = Math.max(1, ...ranked.map(({ overduePaisa }) => overduePaisa));
  return <section className="branch-report-panel">
    <h2>Overdue balance by branch</h2>
    <p>Remaining balance on invoices past their due date</p>
    {ranked.length ? <ol className="branch-balance-chart" aria-label="Overdue balance by branch">
      {ranked.map((row) => <li key={row.id}>
        <div className="branch-balance-label">
          {canCompare
            ? <button type="button" onClick={() => onSelect(row.id)}>{row.name}<small>{row.city} · {row.code}</small></button>
            : <div>{row.name}<small>{row.city} · {row.code}</small></div>}
          <strong>{amount(row.overduePaisa)}</strong>
        </div>
        <div className="branch-balance-track" aria-hidden="true"><span style={{ width: `${row.overduePaisa / max * 100}%` }}/></div>
      </li>)}
    </ol> : <p className="branch-report-empty">No configured branches.</p>}
  </section>;
}

function BranchComparison({ rows, onSelect, canCompare }) {
  return <section id="accounts" className="branch-report-panel branch-report-table-panel">
    <div className="branch-report-panel-heading">
      <h2>Branch summary</h2>
      <p>{number.format(rows.length)} {rows.length === 1 ? 'branch' : 'branches'}</p>
    </div>
    <div className="branch-report-scroll" tabIndex={0} role="region" aria-label="Branch summary table">
      <table className="branch-report-table">
        <thead><tr>
          <th scope="col">Branch</th><th scope="col">Subscribers</th><th scope="col">Expiring soon</th>
          <th scope="col">Suspended</th><th scope="col">Overdue invoices</th><th scope="col">Overdue balance</th>
        </tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}>
          <th scope="row">
            {canCompare ? <button type="button" onClick={() => onSelect(row.id)}>{row.name}<ArrowUpRight size={14} aria-hidden="true"/></button> : row.name}
            <small>{row.city} · {row.code}{row.isActive ? '' : ' · Inactive'}</small>
          </th>
          <td>{number.format(row.subscribers)}</td><td>{number.format(row.expiring)}</td>
          <td>{number.format(row.suspended)}</td>
          <td>{number.format(row.overdue)}</td><td>{amount(row.overduePaisa)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {!rows.length && <p className="branch-report-empty">No branch records are available.</p>}
  </section>;
}

function ReviewTable({ report, kind, setKind, page, setPage, query }) {
  const { data } = query;
  const total = data?.total ?? 0;
  const pageSize = data?.pageSize ?? 20;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const branches = new Map(report.rows.map((row) => [row.id, row.name]));
  const invoice = kind === 'overdue';
  return <section className="branch-report-panel branch-report-table-panel">
    <div className="branch-report-panel-heading"><h2>Accounts and invoices</h2></div>
    <div className="branch-report-filters" role="group" aria-label="Filter accounts and invoices">
      {Object.entries(detailKinds).map(([key, { label }]) => (
        <button key={key} type="button" aria-pressed={kind === key} onClick={() => setKind(key)}>
          {label} <span>{number.format(report.totals[key])}</span>
        </button>
      ))}
    </div>
    {query.isPending ? <LoadingState/> : query.isError ? <ErrorState error={query.error}/> : data.items.length ? (
      <div className="branch-report-scroll" tabIndex={0} role="region" aria-label={`${detailKinds[kind].label} details`}>
        <table className="branch-report-table detail">
          <thead><tr>
            <th scope="col">Customer</th><th scope="col">Branch</th>
            {invoice ? <><th scope="col">Invoice</th><th scope="col">Due date (PKT)</th><th scope="col">Balance</th></> : <>
              <th scope="col">Paid expiry (PKT)</th>
            </>}
          </tr></thead>
          <tbody>{data.items.map((row) => <tr key={row.id}>
            <th scope="row">{invoice ? row.customerName || '—' : <Link to={`/customers/${row.id}`}>{row.customerName}</Link>}</th>
            <td>{branches.get(row.branchId) || '—'}</td>
            {invoice ? <>
              <td><Link to={`/billing/invoices/${row.id}`}>{row.invoiceNumber}</Link></td>
              <td>{timestamp(row.dueAt)}</td><td>{amount(row.overduePaisa)}</td>
            </> : <>
              <td>{timestamp(row.expiresAt)}</td>
            </>}
          </tr>)}</tbody>
        </table>
      </div>
    ) : <p className="branch-report-empty">
      {page > totalPages ? 'This page is no longer available. Go back to see the remaining records.' : detailKinds[kind].empty}
    </p>}
    {data && (totalPages > 1 || page > 1) && <div className="branch-report-pagination">
      <span>{number.format(total)} records · Page {page} of {totalPages}</span>
      <div>
        <button type="button" className="ghost" disabled={page <= 1} onClick={() => setPage(Math.max(1, Math.min(page - 1, totalPages)))}>Previous</button>
        <button type="button" className="ghost" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </div>}
  </section>;
}

export function BranchBillingReportPage() {
  const staff = useAuthStore((s) => s.staff);
  const manager = staff.role === 'manager';
  const [search, setSearch] = useSearchParams();
  const { hash } = useLocation();
  const branchId = search.get('branchId') || '';
  const requestedKind = search.get('kind');
  const kind = Object.hasOwn(detailKinds, requestedKind) ? requestedKind : 'expiring';
  const [review, setReview] = useState({ branchId, kind, page: 1 });
  const page = branchId === review.branchId && kind === review.kind ? review.page : 1;
  const report = useQuery({
    queryKey: ['branch-billing-report', staff.id, branchId],
    queryFn: async () => (await api.get('/billing/reports/branches', { params: { branchId: branchId || undefined } })).data,
    staleTime: 30_000,
  });
  const details = useQuery({
    queryKey: ['branch-billing-details', staff.id, branchId, kind, page],
    queryFn: async () => (await api.get('/billing/reports/branches', { params: { branchId: branchId || undefined, kind, page } })).data,
    enabled: report.isSuccess,
    staleTime: 30_000,
  });
  const data = report.data;
  const reportReady = report.isSuccess;
  useEffect(() => {
    if (reportReady && hash === '#accounts') document.getElementById('accounts')?.scrollIntoView();
  }, [hash, reportReady]);
  const selectBranch = (id) => {
    setReview({ branchId: String(id), kind, page: 1 });
    setSearch({ ...(id ? { branchId: String(id) } : {}), ...(kind !== 'expiring' ? { kind } : {}) });
  };
  const selectKind = (nextKind) => {
    setReview({ branchId, kind: nextKind, page: 1 });
    setSearch({ ...(branchId ? { branchId } : {}), ...(nextKind !== 'expiring' ? { kind: nextKind } : {}) });
  };
  const trend = data?.trend ?? [];
  const trendDate = (entry) => dayDate.format(new Date(`${entry.day}T00:00:00Z`));

  return <div className="branch-report">
    <header className="branch-report-header">
      <div>
        <h1>Branch billing &amp; expiry</h1>
        <p>Review upcoming renewals, overdue balances, and suspended subscriptions.</p>
      </div>
      {!manager && <label>Branch
        <select value={branchId} onChange={(event) => selectBranch(event.target.value)} disabled={!data && !branchId}>
          <option value="">All branches</option>
          {branchId && !data?.options.some((row) => String(row.id) === branchId) && <option value={branchId}>Selected branch</option>}
          {data?.options.map((row) => <option key={row.id} value={row.id}>{row.name} · {row.code}</option>)}
        </select>
      </label>}
    </header>
    {report.isPending ? <LoadingState/> : report.isError ? <ErrorState error={report.error}/> : <>
      <div className="branch-report-context">
        <strong>{manager || branchId ? data.rows[0]?.name : 'All branches'}</strong>
        {trend.length ? <span>Expiry window {trendDate(trend[0])} – {trendDate(trend.at(-1))}</span> : null}
        <span>As of {timestamp(data.asOf)} PKT</span>
      </div>
      <div className="branch-report-metrics">
        <Metric label="Subscribers" value={number.format(data.totals.subscribers)} note="Active, expired and suspended" icon={UsersRound}/>
        <Metric label="Expiring soon" value={number.format(data.totals.expiring)} note="Next seven calendar days" icon={CalendarClock} tone="teal"/>
        <Metric label="Suspended" value={number.format(data.totals.suspended)} note="Suspended subscriber accounts" icon={WifiOff} tone="red"/>
        <Metric label="Overdue balance" value={amount(data.totals.overduePaisa)}
          note={`${number.format(data.totals.overdue)} overdue ${data.totals.overdue === 1 ? 'invoice' : 'invoices'}`} icon={CircleDollarSign} tone="amber"/>
      </div>
      <div className="branch-report-charts">
        <ExpiryChart trend={data.trend}/>
        <OverdueChart rows={data.rows} onSelect={selectBranch} canCompare={!manager && !branchId}/>
      </div>
      <BranchComparison rows={data.rows} onSelect={selectBranch} canCompare={!manager && !branchId}/>
      <ReviewTable report={data} kind={kind} setKind={selectKind} page={page}
        setPage={(next) => setReview({ branchId, kind, page: next })} query={details}/>
      <p className="branch-report-footnote">Subscriptions use the customer’s current branch. Overdue balances use the branch recorded on each invoice.</p>
    </>}
  </div>;
}
