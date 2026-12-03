import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useAuthStore } from '../stores/authStore.js';
import { FilterBar } from '../components/FilterBar.jsx';
import { OpsLedger } from '../components/OpsLedger.jsx';
import { formatCount } from './opsModel.js';

export function BillingPaymentsPage() {
  const role = useAuthStore((s) => s.staff?.role);
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [collection, setCollection] = useState({ customerId: '', invoiceId: '', amount: '', method: 'cash', transactionReference: '', collectionNotes: '', advance: false, advanceMonths: '' });
  const query = useQuery({
    queryKey: ['billing-payments', status],
    queryFn: async () => (await api.get('/billing/payments', { params: { status: status || undefined, pageSize: 50 } })).data,
  });
  const collectionMutation = useMutation({
    mutationFn: () => api.post('/billing/payments/collection', {
      customerId: Number(collection.customerId), invoiceId: collection.invoiceId ? Number(collection.invoiceId) : undefined,
      amount: collection.amount ? Number(collection.amount) : undefined, method: collection.method,
      transactionReference: collection.transactionReference || undefined, collectionNotes: collection.collectionNotes || undefined,
      advance: collection.advance, advanceMonths: collection.advanceMonths ? Number(collection.advanceMonths) : undefined,
      idempotencyKey: `portal-collection-${collection.customerId}-${Date.now()}`,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
      setCollection({ customerId: '', invoiceId: '', amount: '', method: 'cash', transactionReference: '', collectionNotes: '', advance: false, advanceMonths: '' });
    },
  });

  if (query.isLoading) return <LoadingState />;
  if (query.error) return <ErrorState error={query.error} />;

  return (
    <>
      <PageHeader eyebrow="Billing" title="Payments" description="Cash, bank transfer, cheque and advance collections recorded by Billing Service." />
      <OpsLedger tiles={[
        { id: 'total', label: 'Payments', value: formatCount(query.data.total ?? (query.data.items || query.data || []).length), baseline: status ? 'in this filter' : 'loaded' },
        { id: 'ok', label: 'Succeeded on page', value: formatCount((query.data.items || []).filter((payment) => payment.status === 'succeeded').length), baseline: 'this page only' },
        { id: 'failed', label: 'Failed on page', value: formatCount((query.data.items || []).filter((payment) => payment.status === 'failed').length), problem: (query.data.items || []).some((payment) => payment.status === 'failed'), baseline: 'this page only' },
      ]}/>
      <FilterBar groups={[
        { label: 'Status', value: status, onChange: setStatus, options: [{ value: '', label: 'All' }, ...['initiated', 'pending', 'succeeded', 'failed', 'cancelled'].map((item) => ({ value: item, label: item[0].toUpperCase() + item.slice(1) }))] },
      ]}/>
      {['super_admin', 'admin', 'finance', 'dealer_owner', 'dealer_admin', 'billing_staff', 'field_agent'].includes(role) ? (
        <section className="panel" style={{ marginBottom: 18 }}>
          <span className="eyebrow">Staff action</span>
          <h2>Record offline collection</h2>
          <div className="form-grid">
            <label>Customer ID<input value={collection.customerId} onChange={(e) => setCollection({ ...collection, customerId: e.target.value })} /></label>
            <label>Invoice ID (optional)<input value={collection.invoiceId} onChange={(e) => setCollection({ ...collection, invoiceId: e.target.value })} /></label>
            <label>Amount (optional if invoice)<input type="number" min="1" value={collection.amount} onChange={(e) => setCollection({ ...collection, amount: e.target.value })} /></label>
            <label>Payment method<select value={collection.method} onChange={(e) => setCollection({ ...collection, method: e.target.value })}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="cheque">Cheque</option></select></label>
            <label>Transaction / cheque reference<input value={collection.transactionReference} onChange={(e) => setCollection({ ...collection, transactionReference: e.target.value })}/></label>
            <label>Notes<input value={collection.collectionNotes} onChange={(e) => setCollection({ ...collection, collectionNotes: e.target.value })}/></label>
            <label><span>Advance payment</span><select value={collection.advance ? 'yes' : 'no'} onChange={(e) => setCollection({ ...collection, advance: e.target.value === 'yes' })}><option value="no">No</option><option value="yes">Yes</option></select></label>
            {collection.advance && <label>Advance months<input type="number" min="1" max="24" value={collection.advanceMonths} onChange={(e) => setCollection({ ...collection, advanceMonths: e.target.value })}/></label>}
          </div>
          <button className="primary" style={{ marginTop: 12 }} disabled={collectionMutation.isPending || !collection.customerId} onClick={() => collectionMutation.mutate()}>
            Confirm collection
          </button>
          {collectionMutation.error ? <p className="form-error">{collectionMutation.error.response?.data?.message || collectionMutation.error.message}</p> : null}
        </section>
      ) : null}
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
