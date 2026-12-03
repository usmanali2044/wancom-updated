import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';

export function BillingInvoiceDetailsPage() {
  const { id } = useParams();
  const query = useQuery({
    queryKey: ['billing-invoice', id],
    queryFn: async () => (await api.get(`/billing/invoices/${id}`)).data,
  });
  if (query.isLoading) return <LoadingState />;
  if (query.error) return <ErrorState error={query.error} />;
  const inv = query.data;
  return (
    <>
      <Link className="back" to="/billing/invoices"><ArrowLeft size={16} /> Invoices</Link>
      <PageHeader
        eyebrow={inv.radiusUsername?.startsWith('safepay-demo-') ? `${inv.invoiceNumber} · Safepay Test Mode` : inv.invoiceNumber}
        title={`Invoice for ${inv.customerName || `customer #${inv.customerId}`}`}
        description={`${inv.dealerName || 'Direct customer'} · ${inv.city || 'Unknown city'} · ${inv.packageName || 'No package'} · Due ${new Date(inv.dueAt).toLocaleDateString()}`}
        actions={<StatusBadge value={inv.status} />}
      />
      <div className="detail-grid">
        <section className="panel">
          <span className="eyebrow">Totals</span>
          <dl>
            <dt>Subtotal</dt><dd>Rs {inv.subtotal}</dd>
            <dt>Discount</dt><dd>− Rs {inv.discountTotal}</dd>
            <dt>Installation</dt><dd>Rs {inv.installationTotal}</dd>
            <dt>Credit applied</dt><dd>− Rs {inv.creditApplied}</dd>
            <dt>Total</dt><dd>Rs {inv.total}</dd>
            <dt>Paid</dt><dd>Rs {inv.paidAmount}</dd>
            <dt>Balance due</dt><dd>Rs {inv.balanceDue}</dd>
            <dt>Billing month</dt><dd>{inv.billingMonth || '—'}</dd>
            <dt>RADIUS status</dt><dd>{inv.radiusSuspended ? 'Suspended' : 'Active / unchanged'}</dd>
          </dl>
        </section>
        <section className="panel">
          <span className="eyebrow">Line items</span>
          <h2>Immutable charge breakdown</h2>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Type</th><th>Description</th><th>Qty</th><th>Unit</th><th>Line</th></tr></thead>
              <tbody>
                {(inv.items || []).map((item) => (
                  <tr key={item.id}>
                    <td>{item.type}</td>
                    <td>{item.description}</td>
                    <td>{item.quantity}</td>
                    <td>Rs {item.unitAmount}</td>
                    <td>Rs {item.lineTotal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <section className="panel" style={{ marginTop: 18 }}>
        <span className="eyebrow">Payments</span>
        <h2>Linked payments</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Payment</th><th>Method</th><th>Amount</th><th>Status</th><th>When</th></tr></thead>
            <tbody>
              {(inv.payments || []).map((p) => (
                <tr key={p.id}>
                  <td>{p.paymentNumber}</td>
                  <td>{p.method === 'safepay_sandbox' ? 'Safepay (Test Mode)' : p.method}</td>
                  <td>Rs {p.amount}</td>
                  <td><StatusBadge value={p.status} /></td>
                  <td>{new Date(p.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!inv.payments?.length && <div className="table-footer">No payments yet.</div>}
        </div>
      </section>
    </>
  );
}
