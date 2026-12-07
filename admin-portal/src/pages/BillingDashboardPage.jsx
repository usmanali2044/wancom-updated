import { useQuery } from '@tanstack/react-query';
import { ArrowDownToLine, CircleAlert, FileText, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { CityMark } from '../components/CityMark.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';

export function BillingDashboardPage() {
  const query = useQuery({
    queryKey: ['billing-dashboard'],
    queryFn: async () => (await api.get('/billing/dashboard')).data,
  });
  if (query.isLoading) return <LoadingState />;
  if (query.error) return <ErrorState error={query.error} />;
  const d = query.data;

  return (
    <>
      <PageHeader
        title="Billing overview"
        description="Track invoices, collections and overdue balances."
      />
      <div className="metric-grid billing-overview-metrics">
        <article className="metric teal"><div><span>Issued this month</span><strong>Rs {d.totalIssuedThisMonth}</strong></div><FileText aria-hidden="true"/></article>
        <article className="metric green"><div><span>Collected</span><strong>Rs {d.totalCollected}</strong></div><ArrowDownToLine aria-hidden="true"/></article>
        <article className="metric red"><div><span>Overdue</span><strong>Rs {d.overdueAmount}</strong></div><CircleAlert aria-hidden="true"/></article>
        <article className="metric navy"><div><span>Overdue customers</span><strong>{d.counts?.overdueCustomers ?? 0}</strong></div><Users aria-hidden="true"/></article>
      </div>
      <div className="detail-grid" style={{ marginBottom: 18 }}>
        <section className="panel">
          <h2>Collections by city</h2>
          <div className="billing-city-list">
            {Object.entries(d.collectionsByCity || {}).map(([city, values]) => (
              <article key={city}>
                <h3><CityMark city={city} size={28} />{city}</h3>
                <dl>
                  <dt>Collected</dt><dd>Rs {values.collected}</dd>
                </dl>
              </article>
            ))}
            {!Object.keys(d.collectionsByCity || {}).length && <p className="muted">No collections for this period.</p>}
          </div>
        </section>
        <section className="panel">
          <h2>Payment method breakdown</h2>
          {Object.keys(d.paymentMethodBreakdown || {}).length ? (
            <dl>
              {Object.entries(d.paymentMethodBreakdown).map(([method, amount]) => (
                <div key={method} style={{ display: 'contents' }}>
                  <dt>{method}</dt>
                  <dd>Rs {amount}</dd>
                </div>
              ))}
            </dl>
          ) : <p className="muted">No successful payments this month yet.</p>}
        </section>
      </div>
      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-heading">
          <h2>Recent transactions</h2>
          <Link className="ghost" to="/billing/payments">View payments</Link>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Payment</th><th>Customer</th><th>Method</th><th>Amount</th><th>Status</th><th>When</th></tr></thead>
            <tbody>
              {(d.recentTransactions || []).map((p) => (
                <tr key={p.id}>
                  <td>{p.paymentNumber}</td>
                  <td>#{p.customerId}</td>
                  <td>{p.method}</td>
                  <td>Rs {p.amount}</td>
                  <td><StatusBadge value={p.status} /></td>
                  <td>{new Date(p.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!d.recentTransactions?.length && <div className="table-footer">No transactions yet.</div>}
        </div>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>Upcoming due dates</h2>
          <Link className="ghost" to="/billing/invoices">View invoices</Link>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Invoice</th><th>Customer</th><th>Package</th><th>Balance</th><th>Due</th><th>Status</th></tr></thead>
            <tbody>
              {(d.upcomingDue || []).map((inv) => (
                <tr key={inv.id}>
                  <td><Link to={`/billing/invoices/${inv.id}`}>{inv.invoiceNumber}</Link></td>
                  <td>#{inv.customerId}</td>
                  <td>{inv.packageName || '—'}</td>
                  <td>Rs {inv.balanceDue}</td>
                  <td>{new Date(inv.dueAt).toLocaleDateString()}</td>
                  <td><StatusBadge value={inv.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!d.upcomingDue?.length && <div className="table-footer">No upcoming dues.</div>}
        </div>
      </section>
    </>
  );
}
