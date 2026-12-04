import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Banknote, Building2, Download, Trophy, Users, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuthStore } from '../stores/authStore.js';
import { cityPerformance, reportMoney } from '../lib/cityPerformance.js';
import { monthlyCityStatement } from '../lib/monthlyCityStatement.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import './company-dashboard.css';

const currency = new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' });
const count = new Intl.NumberFormat('en-PK');
const month = new Intl.DateTimeFormat('en-PK', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const money = (paisa) => currency.format(paisa / 100);
const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);
const reportLogo = '/assets/wancom-logo.png';

function Metric({ icon: Icon, label, value, detail }) {
  return <article className="company-metric">
    <Icon size={20} aria-hidden="true"/>
    <span>{label}</span><strong>{value}</strong><small>{detail}</small>
  </article>;
}

function SalesColumns({ title, subtitle, rows }) {
  const peak = Math.max(0, ...rows.map((row) => row.paisa));
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(peak / 4, 100)));
  const step = Math.ceil(peak / 4 / magnitude || 1) * magnitude;
  const ceiling = step * 4;
  const axis = new Intl.NumberFormat('en-PK', { notation: 'compact', maximumFractionDigits: 1 });
  return <section className="company-panel">
    <h2>{title}</h2>
    <p>{subtitle}</p>
    {rows.length > 0 && <div className="company-column-chart">
      <div className="company-column-axis" aria-hidden="true">
        {[4, 3, 2, 1, 0].map((tick) => <span key={tick}>{axis.format(step * tick / 100)}</span>)}
      </div>
      <div className="company-column-scroll">
        <ul className="company-columns" aria-label={`${title} in PKR`}>
          {rows.map(({ id, label, paisa, color, current }) => <li key={id} style={{
            '--branch-color': color,
          }}>
            <div className="company-column-cell">
              <button className="company-column" type="button" style={{ '--bar-height': `${paisa / ceiling * 100}%` }}
                aria-label={`${label}${current ? ', month to date' : ''}, ${money(paisa)}`} onClick={(event) => event.currentTarget.focus()}>
                <span className="company-column-tooltip" aria-hidden="true">{money(paisa)}</span>
              </button>
            </div>
            <span className="company-column-label">{label}{current && <small>Month to date</small>}</span>
          </li>)}
        </ul>
      </div>
    </div>}
    {!peak && <p>No confirmed collections for this period.</p>}
  </section>;
}

function SalesChart({ title, subtitle, rows }) {
  const maximum = Math.max(1, ...rows.map((row) => row.paisa));
  return <section className="company-panel">
    <h2>{title}</h2><p>{subtitle}</p>
    <ol className="company-bars">
      {rows.map(({ id, label, paisa }) => <li key={id}>
        <div><span>{label}</span><strong>{money(paisa)}</strong></div>
        <span className="company-track" aria-hidden="true"><span style={{ width: `${paisa / maximum * 100}%` }}/></span>
      </li>)}
    </ol>
    {!rows.some((row) => row.paisa > 0) && <p>No confirmed collections for this period.</p>}
  </section>;
}

function CityPerformanceReport({ data, refresh, endpoint, accountId }) {
  const showButton = useRef(null);
  const [selectedCity, setCity] = useState('');
  const { branch } = data;
  const city = branch?.city ?? selectedCity;
  const latestMonth = data.sales.months.at(-1)?.period ?? '';
  const [month, setMonth] = useState(latestMonth);
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const cities = [...new Set([...data.branches, ...data.customers.groups].map((row) => row.city).filter(Boolean))].sort();
  const report = visible ? cityPerformance(city, data) : null;
  const detail = useQuery({
    queryKey: ['performance-monthly-report', accountId, endpoint, branch?.id, city, month],
    enabled: visible && Boolean(city && month),
    queryFn: async ({ signal }) => (await api.get(`${endpoint}/monthly-report`, {
      signal, params: branch ? { month } : { city, month },
    })).data,
    refetchInterval: 10_000,
  });
  const statement = detail.data ? monthlyCityStatement(detail.data) : null;

  async function showReport(event) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      await refresh({ throwOnError: true });
      setVisible(true);
    } catch {
      setError('Could not refresh the report. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function downloadReport() {
    setDownloading(true);
    setError('');
    try {
      const [{ cityPerformancePdf }, logo] = await Promise.all([
        import('../lib/cityPerformancePdf.js'),
        fetch(reportLogo).then(async (response) => {
          if (!response.ok) throw new Error('The WANCOM logo could not be loaded');
          return new Uint8Array(await response.arrayBuffer());
        }),
      ]);
      const name = (branch?.name ?? city).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      cityPerformancePdf(report, logo, statement).save(`wancom-${name}-${month}.pdf`);
    } catch {
      setError('Could not download the report. Please try again.');
    } finally {
      setDownloading(false);
    }
  }

  return <section className="company-panel company-report">
    <h2>{branch ? 'Branch performance report' : 'City performance report'}</h2>
    <form className="company-report-controls" onSubmit={showReport}>
      {branch ? <p><strong>{branch.name}</strong> · {city}</p> : <label>City<select value={city} required disabled={loading} onChange={(event) => {
        setCity(event.target.value);
        setVisible(false);
        setError('');
      }}>
        <option value="">Select a city</option>
        {cities.map((name) => <option key={name}>{name}</option>)}
      </select></label>}
      <label>Report month<input type="month" min="2000-01" max={latestMonth} value={month} required disabled={loading} onChange={(event) => {
        setMonth(event.target.value);
        setVisible(false);
        setError('');
      }}/></label>
      <button ref={showButton} className="primary" disabled={!city || !month || loading}>{loading ? 'Refreshing…' : 'Show report'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {report && <div className="company-report-preview">
      <header className="company-report-heading">
        <div className="company-report-brand">
          <img src={reportLogo} alt="WANCOM" width="422" height="147"/>
          <div><h3>{report.branchName ?? report.city} performance report</h3><p>As of {report.asOf}</p></div>
        </div>
        <button type="button" className="company-close-report" onClick={() => {
          setVisible(false);
          setError('');
          showButton.current?.focus();
        }}>
          <X size={16} aria-hidden="true"/> Close report
        </button>
      </header>
      <dl className="company-queue company-report-metrics">
        <div><dt>Total subscribers</dt><dd>{report.subscribers}</dd></div>
        <div><dt>Month-to-date collections</dt><dd>{reportMoney(report.monthPaisa)}</dd></div>
        <div><dt>All-time collections</dt><dd>{reportMoney(report.salesPaisa)}</dd></div>
        <div><dt>Outstanding balance</dt><dd>{reportMoney(report.outstandingPaisa)}</dd></div>
      </dl>
      <p>{report.active} active · {report.expired} expired · {report.suspended} suspended · {report.paidInvoices} invoices paid · {report.openInvoices} open</p>
      <SalesChart title="Six-month sales trend" subtitle="Confirmed branch collections by month. Latest month is month-to-date."
        rows={report.monthly.map((row) => ({ ...row, id: row.label }))}/>
      <h4>Monthly statement</h4>
      <div className="table-wrap"><table>
        <thead><tr><th scope="col">Billing month</th><th scope="col">Invoices issued</th><th scope="col">Amount billed</th><th scope="col">Collections received</th></tr></thead>
        <tbody>{report.monthly.map((row, index) => <tr key={row.label}>
          <th scope="row">{row.label}{index === report.monthly.length - 1 && <small>Month to date</small>}</th>
          <td>{row.invoices}</td><td>{reportMoney(row.billedPaisa)}</td><td>{reportMoney(row.paisa)}</td>
        </tr>)}</tbody>
      </table></div>
      <p>Invoices are counted by issue date and collections by payment date. Collections can include payments for earlier bills.</p>
      <h4>Branch breakdown</h4>
      <div className="table-wrap"><table>
        <thead><tr><th scope="col">Branch</th><th scope="col">Subscribers</th><th scope="col">Month to date</th><th scope="col">All-time sales</th></tr></thead>
        <tbody>{report.branches.map((branch) => <tr key={branch.id}>
          <th scope="row">{branch.name}</th><td>{branch.subscribers}</td><td>{reportMoney(branch.monthPaisa)}</td><td>{reportMoney(branch.salesPaisa)}</td>
        </tr>)}</tbody>
      </table></div>
      {!report.branches.length && <p>No branches are assigned to this city.</p>}
      {report.includesTestPayments && <p>Collections may include confirmed test payments.</p>}
      <p>Sales are attributed to their assigned branch. Applied credit is excluded.</p>
      {detail.isPending && <p role="status">Loading monthly details…</p>}
      {detail.isError && <p role="alert">Could not load monthly details. <button type="button" onClick={() => detail.refetch()}>Retry</button></p>}
      {statement && <MonthlyStatement statement={statement}/>}
      <button type="button" className="primary company-download" onClick={downloadReport} disabled={downloading || !statement || detail.isError}>
        <Download size={16} aria-hidden="true"/> {downloading ? 'Preparing PDF…' : 'Download PDF'}
      </button>
    </div>}
  </section>;
}

function MonthlyStatement({ statement }) {
  const maximum = Math.max(1, ...statement.comparison.flatMap(({ billed, collected }) => [billed, collected]));
  return <div className="company-month-detail">
    <section className="company-panel">
      <h3>{statement.title}</h3>
      <p>Subscriber billing vs collections</p>
      <ol className="company-bars">
        {statement.comparison.map((row) => <li key={row.label}>
          <strong>{row.label}</strong>
          {[['Billed', row.billed], ['Collected', row.collected]].map(([label, value]) => <section key={label}>
            <div><span>{label}</span><strong>{reportMoney(value)}</strong></div>
            <span className={`company-track company-${label.toLowerCase()}`} aria-hidden="true">
              <span style={{ width: `${value / maximum * 100}%` }}/>
            </span>
          </section>)}
        </li>)}
      </ol>
    </section>
    {statement.tables.map((table) => <section className="company-panel" key={table.title}>
      <h4>{table.title}</h4><p>{table.note}</p>
      {table.rows.length ? <div className="table-wrap"><table>
        <thead><tr>{table.headings.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
        <tbody>{table.rows.map((row) => <tr key={row.join('|')}>
          {row.map((value, index) => index === 0 ? <th scope="row" key={table.headings[index]}>{value}</th>
            : <td key={table.headings[index]}>{value}</td>)}
        </tr>)}</tbody>
      </table></div> : <p>No records for this section.</p>}
    </section>)}
  </div>;
}

function CitySubscribersChart({ branches, groups }) {
  const byCity = new Map(branches.map(({ city }) => [city, 0]));
  const branchCities = new Map(branches.map(({ id, city }) => [id, city]));
  for (const group of groups) {
    const city = group.city || branchCities.get(group.branchId) || 'Unassigned';
    byCity.set(city, (byCity.get(city) ?? 0) + group.count);
  }
  const cities = [...byCity].sort(([a], [b]) => a.localeCompare(b)).map(([city, users], index) => ({
    city, users, color: `hsl(${(index * 137.508 + 165) % 360} 57% 42%)`,
  })).sort((a, b) => b.users - a.users || a.city.localeCompare(b.city));
  const subscribers = total(cities, 'users');
  const share = new Intl.NumberFormat('en-PK', { style: 'percent', maximumFractionDigits: 1 });
  let angle = 0;
  const slices = cities.filter(({ users }) => users > 0).map(({ users, color }) => {
    const start = angle;
    angle += users / subscribers * 360;
    return `${color} ${start}deg ${angle}deg`;
  });
  return <section className="company-panel">
    <h2>Subscribers by city</h2>
    {subscribers > 0 && <p>{cities[0].city} has the largest subscriber share, with {count.format(cities[0].users)} subscribers ({share.format(cities[0].users / subscribers)}).</p>}
    <div className="company-city-chart">
      <div className="company-donut" aria-hidden="true" style={{
        background: slices.length ? `conic-gradient(${slices.join(', ')})` : undefined,
      }}><div><strong>{count.format(subscribers)}</strong><small>Subscribers</small></div></div>
      <ul className="company-city-legend" aria-label="Subscriber counts and shares by city">
        {cities.map(({ city, users, color }) => <li key={city}>
          <span><i aria-hidden="true" style={{ background: color }}/>{city}</span>
          <strong>{count.format(users)} <small>({share.format(subscribers ? users / subscribers : 0)})</small></strong>
        </li>)}
        {!subscribers && <li>No subscribers recorded yet.</li>}
      </ul>
    </div>
  </section>;
}

export function CompanyDashboardPage() {
  const staff = useAuthStore((state) => state.staff);
  const endpoint = staff.role === 'manager' ? '/dashboard/branch' : '/dashboard/company';
  const query = useQuery({
    queryKey: ['performance-dashboard', endpoint, staff.id, staff.allowedBranchIds],
    queryFn: async ({ signal }) => (await api.get(endpoint, { signal })).data,
    refetchInterval: 10_000,
  });
  if (query.isLoading) return <LoadingState label="Loading dashboard"/>;
  if (query.error) return <ErrorState error={query.error}/>;
  const { branch: assignedBranch, branches, customers, sales, wholesale } = query.data;
  const branchById = new Map(branches.map((branch) => [branch.id, {
    ...branch, customers: 0, active: 0, suspended: 0, expired: 0, paisa: 0,
  }]));
  const unassigned = { id: 'unassigned', name: 'Unassigned', customers: 0, active: 0, suspended: 0, expired: 0, paisa: 0 };
  for (const group of customers.groups) {
    const branch = branchById.get(group.branchId) ?? unassigned;
    branch.customers += group.count;
    branch[group.status] += group.count;
  }
  for (const row of sales.allTime) (branchById.get(row.branchId) ?? unassigned).paisa += row.paisa;
  const ranked = [...branchById.values()].sort((a, b) => b.paisa - a.paisa || a.name.localeCompare(b.name));
  const rows = unassigned.customers || unassigned.paisa ? [...ranked, unassigned] : ranked;
  const wholesaleByMonth = new Map((wholesale?.months ?? []).map(({ period, paisa }) => [period, paisa]));
  const trend = sales.months.map(({ period, rows: monthly }) => ({
    id: period, label: month.format(new Date(`${period}-01T00:00:00Z`)),
    paisa: total(monthly, 'paisa') + (wholesaleByMonth.get(period) ?? 0),
  }));
  const subscriberSales = total(rows, 'paisa');
  const dealerSales = wholesale?.totalPaisa ?? 0;
  const highest = ranked[0]?.paisa > 0 ? ranked[0] : null;

  return <div className="company-dashboard">
    <header className="company-heading">
      <div><h1>Dashboard</h1><p>{assignedBranch ? `${assignedBranch.name} · ${assignedBranch.city}` : 'Company-wide subscriber, sales and operations figures'}</p>
        {sales.includesTestPayments && <p>Sales figures include confirmed test payments.</p>}
      </div>
      <span>Updated {new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi' }).format(new Date(sales.asOf))} PKT</span>
    </header>

    <div className="company-metrics">
      <Metric icon={Users} label="Total subscribers" value={count.format(total(rows, 'customers'))} detail={`${count.format(total(rows, 'active'))} active`}/>
      {assignedBranch
        ? <Metric icon={Building2} label="Assigned branch" value={assignedBranch.name} detail={assignedBranch.city}/>
        : <Metric icon={Building2} label="Branches" value={count.format(branches.length)} detail={`${count.format(branches.filter((branch) => branch.isActive).length)} active`}/>}
      <Metric icon={Banknote} label="Total sales collected" value={money(subscriberSales + dealerSales)} detail={`${money(trend.at(-1)?.paisa ?? 0)} this month`}/>
      {assignedBranch
        ? <Metric icon={Banknote} label="Outstanding balance" value={money(total(sales.invoices, 'balancePaisa'))} detail="Current invoice balances"/>
        : <Metric icon={Trophy} label="Highest sales branch" value={highest?.name ?? 'No sales yet'} detail={highest ? money(highest.paisa) : 'All-time confirmed collections'}/>}
    </div>

    <div className={assignedBranch ? 'company-charts company-charts-single' : 'company-charts'}>
      {!assignedBranch && <SalesColumns title="Sales by branch" subtitle="All-time confirmed collections, excluding applied credit"
        rows={rows.map(({ id, name, paisa }) => ({
          id, label: name, paisa, color: id === 'unassigned' ? '#737989' : `hsl(${(137.508 * (id - 1) + 165) % 360} 60% 41%)`,
        }))}/>}
      <SalesColumns title="Monthly sales trend" subtitle={wholesale ? 'Subscriber and verified dealer collections over the last six months' : 'Confirmed collections over the last six months'}
        rows={trend.map((row, index) => {
          const current = index === trend.length - 1;
          return { ...row, current, color: current ? '#21836e' : '#5478b6' };
        })}/>
    </div>

    {wholesale && <SalesChart title="Dealer bandwidth collections"
      subtitle={`${money(dealerSales)} verified dealer collections · ${money(subscriberSales)} confirmed subscriber collections`}
      rows={wholesale.dealers.map(({ dealerId, name, city, paisa }) => ({ id: dealerId, label: city ? `${name} · ${city}` : name, paisa }))}/>}
    {!assignedBranch && <CitySubscribersChart branches={branches} groups={customers.groups}/>}
    <CityPerformanceReport key={`${staff.id}:${assignedBranch?.id ?? 'company'}`} data={query.data} refresh={query.refetch}
      endpoint={endpoint} accountId={staff.id}/>

    <section className="company-panel">
      <h2>Branch performance</h2>
      <div className="table-wrap"><table>
        <thead><tr><th scope="col">Branch</th><th scope="col">Subscribers</th><th scope="col">Active</th><th scope="col">Expired</th><th scope="col">Suspended</th><th scope="col">Sales collected</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}>
          <th scope="row">{row.name}{row.city && <small>{row.city}</small>}</th>
          <td>{count.format(row.customers)}</td><td>{count.format(row.active)}</td>
          <td>{count.format(row.expired)}</td><td>{count.format(row.suspended)}</td><td>{money(row.paisa)}</td>
        </tr>)}</tbody>
      </table></div>
      {!rows.length && <p>No branches or subscribers are recorded yet.</p>}
    </section>

    <section className="company-panel">
      <h2>Operations queue</h2>
      <dl className="company-queue">
        <div><dt>New connections awaiting approval</dt><dd>{count.format(customers.pendingConnections)}</dd></div>
        <div><dt>Pending service requests</dt><dd>{count.format(customers.pendingServiceRequests)}</dd></div>
        <div><dt>Open complaints</dt><dd>{count.format(customers.openComplaints)}</dd></div>
      </dl>
    </section>
  </div>;
}
