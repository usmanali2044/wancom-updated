import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuthStore } from '../stores/authStore.js';
import { ReceiptPreview } from './DealerBandwidthPage.jsx';

const pkr = new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' });
const date = new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeZone: 'Asia/Karachi' });
const errorText = (error) => error?.response?.data?.message ?? 'Could not load or update the review queue.';

export function DealerReviewQueue() {
  const actor = useAuthStore((state) => state.staff);
  const client = useQueryClient();
  const key = ['dealer-review-queue', actor.id];
  const [receipt, setReceipt] = useState(null);
  const [decision, setDecision] = useState(null);
  const query = useQuery({
    queryKey: key, queryFn: async ({ signal }) => (await api.get('/dealers/review-queue', { signal })).data,
    refetchInterval: 10_000,
  });
  const review = useMutation({
    mutationFn: ({ url, body }) => api.patch(url, body),
    onSuccess: (_result, item) => {
      setDecision(null);
      void client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: ['dealers'] });
      void client.invalidateQueries({ queryKey: ['dealer-bandwidth'] });
      void client.invalidateQueries({ queryKey: ['dealer-bill-statement'] });
      void client.invalidateQueries({ queryKey: ['dealer', String(item.dealerId)] });
    },
    onError: () => { void client.invalidateQueries({ queryKey: key }); },
  });
  const queue = query.data;
  function paymentDecision(row, status) {
    setDecision({
      url: `/dealers/isp-payments/${row.id}/verify`, body: { status }, dealerId: row.dealer.id,
      label: status === 'verified' ? 'Verify payment' : 'Reject payment',
      detail: `${row.dealer.businessName} · ${pkr.format(row.amount)} · ${row.transactionRef || row.paymentRef}`,
    });
  }
  function bandwidthDecision(row, status) {
    setDecision({
      url: `/dealers/${row.dealer.id}/bandwidth/requests/${row.id}`, body: { decision: status }, dealerId: row.dealer.id,
      label: status === 'approved' ? 'Approve bandwidth request' : 'Reject bandwidth request',
      detail: `${row.dealer.businessName} · ${row.mbps} Mbps · ${pkr.format(row.mbps * Number(row.unitRate))} per month`,
    });
  }
  return <section className="panel stack" aria-labelledby="dealer-review-heading">
    <div className="panel-heading">
      <div><h2 id="dealer-review-heading">Dealer review queue</h2><p className="muted">Check payment receipts and review bandwidth requests here.</p></div>
      <button className="ghost" type="button" disabled={query.isFetching} onClick={() => query.refetch()}>Refresh</button>
    </div>
    {query.isPending && <p role="status">Loading dealer submissions…</p>}
    {query.error && <p className="form-error" role="alert">{errorText(query.error)}</p>}
    {queue && <>
      <h3>Payments awaiting verification ({queue.payments.length})</h3>
      {queue.payments.length ? <div className="table-wrap"><table>
        <thead><tr><th>Dealer</th><th>Bill month</th><th>Amount</th><th>Reference</th><th>Receipt</th><th>Submitted</th>{queue.canVerify && <th>Action</th>}</tr></thead>
        <tbody>{queue.payments.map((row) => <tr key={row.id}>
          <td><Link to={`/dealers/${row.dealer.id}`}>{row.dealer.businessName}</Link><small className="block">{row.dealer.code}</small></td>
          <td>{row.forMonth || '—'}</td><td>{pkr.format(row.amount)}<small className="block">{row.paymentMethod.replaceAll('_', ' ')}</small></td>
          <td>{row.transactionRef || row.paymentRef}</td>
          <td>{row.hasReceipt ? <button type="button" className="ghost compact" onClick={() => setReceipt(row)}>View receipt</button> : 'No image attached'}</td>
          <td>{date.format(new Date(row.createdAt))}</td>
          {queue.canVerify && <td><button className="primary compact" type="button" onClick={() => paymentDecision(row, 'verified')}>Verify</button>{' '}
            <button className="ghost compact" type="button" onClick={() => paymentDecision(row, 'rejected')}>Reject</button></td>}
        </tr>)}</tbody>
      </table></div> : <p className="muted">No payments awaiting verification.</p>}
      <h3>Bandwidth requests awaiting review ({queue.requests.length})</h3>
      {queue.requests.length ? <div className="table-wrap"><table>
        <thead><tr><th>Dealer</th><th>Requested capacity</th><th>Quoted monthly bill</th><th>Submitted</th>{queue.canReview && <th>Action</th>}</tr></thead>
        <tbody>{queue.requests.map((row) => <tr key={row.id}>
          <td><Link to={`/dealers/${row.dealer.id}`}>{row.dealer.businessName}</Link><small className="block">{row.dealer.code}</small></td>
          <td>{row.mbps} Mbps{row.note && <small className="block">{row.note}</small>}</td>
          <td>{pkr.format(row.mbps * Number(row.unitRate))}</td><td>{date.format(new Date(row.createdAt))}</td>
          {queue.canReview && <td><button className="primary compact" type="button" onClick={() => bandwidthDecision(row, 'approved')}>Approve</button>{' '}
            <button className="ghost compact" type="button" onClick={() => bandwidthDecision(row, 'rejected')}>Reject</button></td>}
        </tr>)}</tbody>
      </table></div> : <p className="muted">No bandwidth requests awaiting review.</p>}
    </>}
    {review.isSuccess && !decision && <p role="status">Review saved.</p>}
    {receipt && <ReceiptPreview path={`/dealers/${receipt.dealer.id}/bandwidth/payments/${receipt.id}/receipt`}
      reference={receipt.transactionRef || receipt.paymentRef} onClose={() => setReceipt(null)}/>}
    {decision && <div className="modal-backdrop"><section className="modal stack" role="dialog" aria-modal="true" aria-labelledby="dealer-decision-heading">
      <h2 id="dealer-decision-heading">{decision.label}</h2><p>{decision.detail}</p>
      {review.error && <p role="alert" className="form-error">{errorText(review.error)}</p>}
      <div className="panel-heading">
        <button type="button" className="ghost" autoFocus disabled={review.isPending} onClick={() => { review.reset(); setDecision(null); }}>Cancel</button>
        <button type="button" className="primary" disabled={review.isPending} onClick={() => review.mutate(decision)}>{review.isPending ? 'Saving…' : decision.label}</button>
      </div>
    </section></div>}
  </section>;
}
