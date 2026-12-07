import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { FilterBar } from '../components/FilterBar.jsx';
import { OpsLedger } from '../components/OpsLedger.jsx';
import { formatCount } from './opsModel.js';

export function BillingPaymentsPage() {
  const [status, setStatus] = useState('');
  const query = useQuery({
    queryKey: ['billing-payments', status],
    queryFn: async () => (await api.get('/billing/payments', { params: { status: status || undefined, pageSize: 50 } })).data,
  });
  if (query.isLoading) return <LoadingState />;
  if (query.error) return <ErrorState error={query.error} />;

  return (
    <>
      <PageHeader eyebrow="Billing" title="Payments" description="View recorded customer payments and their status." />
      <OpsLedger tiles={[
        { id: 'total', label: 'Payments', value: formatCount(query.data.total ?? (query.data.items || query.data || []).length), baseline: status ? 'in this filter' : 'loaded' },
        { id: 'ok', label: 'Succeeded on page', value: formatCount((query.data.items || []).filter((payment) => payment.status === 'succeeded').length), baseline: 'this page only' },
        { id: 'failed', label: 'Failed on page', value: formatCount((query.data.items || []).filter((payment) => payment.status === 'failed').length), problem: (query.data.items || []).some((payment) => payment.status === 'failed'), baseline: 'this page only' },
      ]}/>
      <FilterBar groups={[
        { label: 'Status', value: status, onChange: setStatus, options: [{ value: '', label: 'All' }, ...['initiated', 'pending', 'succeeded', 'failed', 'cancelled'].map((item) => ({ value: item, label: item[0].toUpperCase() + item.slice(1) }))] },
      ]}/>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Payment</th><th>Customer</th><th>Invoice</th><th>Method</th><th>Amount</th><th>Status</th><th>Reference</th><th>When</th></tr>
          </thead>
          <tbody>
            {(query.data.items || []).map((p) => (
              <tr key={p.id}>
                <td>{p.paymentNumber}</td>
                <td>#{p.customerId}</td>
                <td>{p.invoice?.invoiceNumber || p.invoiceId || '—'}</td>
                <td>{p.method === 'safepay_sandbox' ? 'Safepay (Test Mode)' : p.method}</td>
                <td>Rs {p.amount}</td>
                <td><StatusBadge value={p.status} /></td>
                <td>{p.providerReference || '—'}</td>
                <td>{new Date(p.createdAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="table-footer">{query.data.total} recorded payments</div>
      </div>
    </>
  );
}
