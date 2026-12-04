// Layout: Classic strip. The other fit was List and detail; See details opens that
// as a sheet. Tiles do not drive the new-lines chart, because online, expired and
// suspended have no daily history. The chart's number is the line count alone.
// "prior N" stays grey: today is unfinished, so a percent would mix two windows.
import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { canAccess, isDealerRole } from '../lib/access.js';
import { ErrorState } from '../components/LoadingState.jsx';
import { useAuthStore } from '../stores/authStore.js';
import { CityMark } from '../components/CityMark.jsx';
import { StrandChart, TrafficChart } from './OpsCharts.jsx';
import { OpsSheet } from './OpsSheet.jsx';
import { addIsoDays, dayLabel, formatCount, formatGb, present, shareLabel } from './opsModel.js';
import './ops-dashboard.css';

const cities = ['Karachi', 'Islamabad', 'Rawalpindi'];
const ranges = [7, 30, 90];
const money = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 });
const clock = new Intl.DateTimeFormat('en-PK', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi' });
const avg = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 1 });

function rupees(value) {
  return `Rs ${money.format(Number(value) || 0)}`;
}

export function DashboardPage() {
  const staff = useAuthStore((state) => state.staff);
  const [days, setDays] = useState(30);
  const [city, setCity] = useState('');
  const [sheet, setSheet] = useState(null);
  const customers = canAccess(staff.role, 'customers');
  const dashboard = useQuery({
    queryKey: ['dashboard', staff.id, days, city],
    placeholderData: keepPreviousData,
    queryFn: async () => (await api.get('/dashboard', { params: { days, ...(city ? { city } : {}) } })).data,
  });
  const billing = useQuery({
    queryKey: ['branch-billing-report', staff.id],
    enabled: canAccess(staff.role, 'branchBilling') && !city,
    queryFn: async () => (await api.get('/billing/reports/branches')).data,
  });
  useEffect(() => { setSheet(null); }, [days, city]);
  if (dashboard.isLoading && !dashboard.data) return <div className="ops ops-loading" aria-hidden="true"><span/><span/><span/></div>;
  if (dashboard.isError && !dashboard.data) return <ErrorState error={dashboard.error}/>;

  const data = dashboard.data;
  const view = present(data);
  const scope = data.branch ? [data.branch.name, data.branch.city].filter(Boolean).join(' ') : isDealerRole(staff.role) ? staff.dealer?.businessName || 'Dealer' : city || 'All branches';
  const openLines = () => setSheet({
    key: `lines-${city}-${days}`,
    title: 'New lines',
    spec: [
      { label: 'This window', value: formatCount(view.joins.total) },
      { label: 'Prior window', value: formatCount(view.joins.priorTotal), hint: 'The previous window of the same length' },
      { label: 'Finished avg', value: view.joins.days.length > 1 ? avg.format(view.joins.finishedAvg) : '—' },
      { label: 'Busiest day', value: view.joins.busiest ? dayLabel(view.joins.busiest.date) : '—' },
      { label: 'Busiest count', value: view.joins.busiest ? formatCount(view.joins.busiest.count) : '—' },
    ],
    params: customers && view.rangeStart ? { createdFrom: view.rangeStart, createdTo: view.rangeEnd, ...(city ? { city } : {}) } : null,
  });
  const openDay = (day) => setSheet({
    key: `day-${day.date}-${city}`,
    title: dayLabel(day.date),
    spec: [
      { label: 'New lines', value: formatCount(day.count) },
      { label: 'Same day prior', value: view.joins.prior.length ? formatCount(view.joins.prior[view.joins.days.findIndex((item) => item.date === day.date)]?.count || 0) : '—' },
      { label: 'Day', value: day.partial ? 'Unfinished' : 'Closed' },
    ],
    params: customers ? { createdFrom: day.date, createdTo: addIsoDays(day.date, 1), ...(city ? { city } : {}) } : null,
  });
  const openTile = (tile) => setSheet({
    key: `tile-${tile.id}-${city}`,
    title: tile.label,
    spec: [
      { label: tile.label, value: formatCount(tile.value), hint: tile.hint },
      { label: 'Base', value: formatCount(view.total) },
      { label: 'Share', value: tile.baseline },
      ...(tile.id === 'feedback' ? [
        { label: 'In progress', value: formatCount(view.complaints.inProgress) },
        { label: 'High priority', value: formatCount(view.highFeedback) },
      ] : []),
    ],
    params: customers && tile.id !== 'feedback' ? { ...(city ? { city } : {}), ...(tile.id === 'online' ? { online: '1' } : { status: tile.id === 'active' || tile.id === 'expired' || tile.id === 'suspended' ? tile.id : undefined }) } : null,
    action: tile.id === 'feedback' && canAccess(staff.role, 'feedback') ? { href: '/feedback', label: 'Open feedback' } : null,
  });
  const openCity = (row) => setSheet({
    key: `city-${row.city}`,
    title: row.city,
    spec: [
      { label: 'Subscribers', value: formatCount(row.total) },
      { label: 'Active', value: formatCount(row.active) },
      { label: 'Expired', value: formatCount(row.expired) },
      { label: 'Suspended', value: formatCount(row.suspended) },
      { label: 'Online', value: formatCount(row.online), hint: 'PPPoE session updated in the last 10 minutes' },
      { label: 'Share of base', value: shareLabel(row.total, view.total) },
    ],
    params: customers && row.city !== 'Unassigned' ? { city: row.city } : null,
  });
  const openPackage = (row) => setSheet({
    key: `pkg-${row.id ?? 'other'}`,
    title: row.name,
    spec: [
      { label: 'Subscribers', value: formatCount(row.total) },
      { label: 'Share', value: row.share },
      { label: 'Down', value: row.folded ? '—' : `${row.downloadMbps} Mbps` },
      { label: 'Up', value: row.folded ? '—' : `${row.uploadMbps} Mbps` },
      { label: 'Price', value: row.folded ? '—' : rupees(row.pricePkr) },
      { label: 'Term', value: row.folded ? '—' : `${row.durationMonths} mo` },
      { label: 'Active', value: formatCount(row.active) },
      { label: 'Expired', value: formatCount(row.expired) },
      { label: 'Suspended', value: formatCount(row.suspended) },
    ],
    params: customers && row.id ? { packageId: row.id, ...(city ? { city } : {}) } : null,
  });
  const queues = [
    customers && { id: 'expiring', label: 'Service ends in 7 days', value: view.expiring, problem: view.expiringProblem, sheet: () => setSheet({
      key: `expiring-${city}`, title: 'Service ends in 7 days',
      spec: [{ label: 'Subscribers', value: formatCount(view.expiring) }, { label: 'Window', value: '7 days' }, { label: 'Status', value: 'Active' }],
      params: { expiring: '1', ...(city ? { city } : {}) },
      action: canAccess(staff.role, 'branchBilling') ? { href: '/billing/branches?kind=expiring', label: 'Open branch billing' } : null,
    }) },
    canAccess(staff.role, 'connectionRequests') && data.pendingApproval != null && { id: 'approval', label: 'Awaiting approval', value: data.pendingApproval, problem: data.pendingApproval > 0, action: { href: '/connection-requests?view=approval', label: 'Review applications' } },
    canAccess(staff.role, 'connectionRequests') && data.awaitingPayment != null && { id: 'payment', label: 'Awaiting payment', value: data.awaitingPayment, problem: data.awaitingPayment > 0, action: { href: '/connection-requests?view=payment', label: 'Review payments' } },
    canAccess(staff.role, 'serviceRequests') && data.pendingServiceRequests != null && { id: 'requests', label: 'Service requests', value: data.pendingServiceRequests, problem: data.pendingServiceRequests > 0, action: { href: '/service-requests', label: 'Open requests' } },
    canAccess(staff.role, 'feedback') && { id: 'high', label: 'High priority feedback', value: view.highFeedback, problem: view.highFeedback > 0, action: { href: '/feedback', label: 'Open feedback' } },
    !city && billing.data?.totals && { id: 'overdue', label: 'Overdue invoices', value: billing.data.totals.overdue, problem: Number(billing.data.totals.overdue) > 0, action: { href: '/billing/branches?kind=overdue', label: 'Open overdue' } },
  ].filter(Boolean);

  return <div className="ops" data-stale={dashboard.isPlaceholderData ? 'true' : 'false'}>
    <header className="ops-head">
      <div>
        <h1>Subscriber Analytics</h1>
        <p className="ops-scope">{scope}</p>
      </div>
      <div className="ops-controls">
        <div className="ops-segment" role="group" aria-label="Range">
          {ranges.map((value) => <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value)}>{value}d</button>)}
        </div>
        {!data.branch && <div className="ops-segment" role="group" aria-label="City">
          <button type="button" aria-pressed={city === ''} onClick={() => setCity('')}>All</button>
          {cities.map((name) => <button key={name} type="button" aria-pressed={city === name} onClick={() => setCity(name)}><CityMark city={name} size={16} />{name}</button>)}
        </div>}
        <p className="ops-updated"><i/>{data.asOf ? clock.format(new Date(data.asOf)) : '—'}</p>
      </div>
    </header>
    {dashboard.isError && <p className="ops-note" role="alert">Could not refresh. These are the last numbers.</p>}
    <div className="ops-figures">
      <div className="ops-tiles" role="group" aria-label="Subscriber base">
        {view.tiles.map((tile) => <button key={tile.id} type="button" className="ops-tile" data-problem={tile.problem ? 'true' : 'false'} data-kind={tile.id}
          aria-pressed={sheet?.key.startsWith(`tile-${tile.id}`) || false} title={tile.hint} onClick={() => openTile(tile)}>
          <span className="ops-tile-label">{tile.label}</span>
          <strong>{formatCount(tile.value)}</strong>
          <small>{tile.baseline}</small>
        </button>)}
      </div>
      <section className="ops-panel ops-lines">
        <header>
          <div>
            <h2>New lines</h2>
            <p><strong>{formatCount(view.joins.total)}</strong>{view.joins.delta && <small>{view.joins.delta}</small>}</p>
          </div>
          <button type="button" onClick={openLines}>See details</button>
        </header>
        <StrandChart days={view.joins.days} prior={view.joins.prior} onInspect={openDay}/>
        <div className="ops-chips">
          <span><small>Finished avg</small><strong>{view.joins.days.length > 1 ? avg.format(view.joins.finishedAvg) : '—'}</strong></span>
          <span><small>Busiest</small><strong>{view.joins.busiest ? formatCount(view.joins.busiest.count) : '—'}</strong><em>{view.joins.busiest ? dayLabel(view.joins.busiest.date) : ''}</em></span>
          <span className="ops-legend"><i className="ops-swatch-line"/>New <i className="ops-swatch-prior"/>Prior <i className="ops-swatch-today"/>Today</span>
        </div>
      </section>
      <section className="ops-panel">
        <header>
          <div>
            <h2>Download</h2>
            <p><strong>{formatGb(view.traffic.down)}</strong><small>Up {formatGb(view.traffic.up)}</small></p>
          </div>
          <button type="button" onClick={() => setSheet({
            key: `traffic-${city}-${days}`,
            title: 'Traffic',
            spec: [
              { label: 'Download', value: formatGb(view.traffic.down), hint: 'NAS output toward the subscriber' },
              { label: 'Upload', value: formatGb(view.traffic.up), hint: 'NAS input from the subscriber' },
              { label: 'Peak down', value: view.traffic.peak ? formatGb(view.traffic.peak.downloadGb) : '—' },
              { label: 'Peak day', value: view.traffic.peak ? dayLabel(view.traffic.peak.date) : '—' },
            ],
          })}>See details</button>
        </header>
        <TrafficChart days={view.traffic.days}/>
        <div className="ops-chips">
          <span className="ops-legend"><i className="ops-swatch-line"/>Down <i className="ops-swatch-up"/>Up</span>
        </div>
      </section>
      <section className="ops-panel">
        <header><div><h2>Cities</h2></div></header>
        {!view.cityRows.length && <p className="ops-empty">No subscribers in this view.</p>}
        <ul className="ops-rank">
          {view.cityRows.map((row) => <li key={row.city} data-problem={row.problem ? 'true' : 'false'}>
            <button type="button" onClick={() => openCity(row)}>
              <span className="ops-city-name"><CityMark city={row.city} size={20} /><b>{row.city}</b></span>
              <strong>{formatCount(row.total)}</strong>
              <em>{row.problem ? `${formatCount(row.expired)} expired` : shareLabel(row.total, view.total)}</em>
              <i aria-hidden="true">
                <b style={{ width: `${row.total ? row.active / row.total * 100 : 0}%` }}/>
                <b data-part="expired" style={{ width: `${row.total ? row.expired / row.total * 100 : 0}%` }}/>
                <b data-part="suspended" style={{ width: `${row.total ? row.suspended / row.total * 100 : 0}%` }}/>
              </i>
            </button>
          </li>)}
        </ul>
      </section>
      <section className="ops-panel">
        <header><div><h2>Packages</h2></div></header>
        {!view.packages.length && <p className="ops-empty">No package mix in this view.</p>}
        <ul className="ops-rank">
          {view.packages.map((row) => <li key={row.id ?? 'other'}>
            <button type="button" onClick={() => openPackage(row)}>
              <span>{row.name}</span>
              <strong>{formatCount(row.total)}</strong>
              <em>{row.folded ? row.share : rupees(row.pricePkr)}</em>
              <i aria-hidden="true"><b style={{ width: view.total ? `${row.total / view.total * 100}%` : '0%' }}/></i>
            </button>
          </li>)}
        </ul>
      </section>
      {queues.length > 0 && <section className="ops-panel ops-queues">
        <header><div><h2>Queues</h2></div></header>
        <ul>
          {queues.map((queue) => <li key={queue.id} data-problem={queue.problem ? 'true' : 'false'}>
            <span>{queue.label}</span>
            <strong>{formatCount(queue.value)}</strong>
            {queue.sheet && <button type="button" onClick={queue.sheet}>See details</button>}
            {queue.action && <Link to={queue.action.href}>{queue.action.label}</Link>}
          </li>)}
        </ul>
      </section>}
    </div>
    <OpsSheet sheet={sheet} onClose={() => setSheet(null)}/>
  </div>;
}
