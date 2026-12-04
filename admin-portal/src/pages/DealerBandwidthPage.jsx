import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useAuthStore } from '../stores/authStore.js';

const pkr = new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' });
const date = new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeZone: 'UTC' });
const due = (bill) => Math.round((Number(bill.amount) - Number(bill.paidAmount)) * 100) / 100;
const problem = (error) => error?.response?.data?.errors?.[0]?.message || error?.response?.data?.message || error?.message;
const receiptTypes = ['image/jpeg', 'image/png', 'image/webp'];
const receiptLimit = 3 * 1024 * 1024;

function readReceipt(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read the receipt image.'));
    reader.readAsDataURL(file);
  });
}

function BillStatement({ path, accountId, onClose }) {
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const query = useQuery({
    queryKey: ['dealer-bill-statement', accountId, path], gcTime: 0,
    queryFn: async ({ signal }) => (await api.get(path, { signal })).data,
  });
  async function download() {
    setError('');
    setDownloading(true);
    try {
      const { dealerBillPdf } = await import('../lib/dealerBillPdf.js');
      const { dealer, bill } = query.data;
      const code = dealer.code.replace(/[^A-Za-z0-9_-]+/g, '-');
      dealerBillPdf(query.data).save(`WANCOM-${code}-${bill.month}-WB-${bill.id}.pdf`);
    } catch {
      setError('Could not download the bill. Please try again.');
    } finally {
      setDownloading(false);
    }
  }
  const statement = query.data;
  return <div className="modal-backdrop"><section className="modal stack" role="dialog" aria-modal="true" aria-labelledby="dealer-bill-heading">
    <div className="panel-heading"><div><span className="eyebrow">Dealer bandwidth bill</span>
      <h2 id="dealer-bill-heading">{statement?.dealer.businessName ?? 'Bill statement'}</h2></div>
      <button type="button" className="ghost" autoFocus disabled={downloading} onClick={onClose}>Close</button>
    </div>
    {query.isPending && <p role="status">Loading statement…</p>}
    {query.isError && <p role="alert" className="form-error">{problem(query.error)}</p>}
    {statement && <>
      <dl>
        <dt>Bill number</dt><dd>WB-{statement.bill.id}</dd>
        <dt>Billing month</dt><dd>{statement.bill.month}</dd>
        <dt>Due date</dt><dd>{date.format(new Date(statement.bill.dueDate))}</dd>
        <dt>Capacity × rate</dt><dd>{statement.bill.mbps} Mbps × {pkr.format(statement.bill.unitRate)}</dd>
        <dt>Billed</dt><dd>{pkr.format(statement.bill.amount)}</dd>
        <dt>Verified payments</dt><dd>{pkr.format(statement.bill.paidAmount)}</dd>
        <dt>Balance</dt><dd><strong>{pkr.format(due(statement.bill))}</strong></dd>
      </dl>
      <h3>Payments for this bill</h3>
      {statement.payments.length ? <div className="table-wrap"><table>
        <thead><tr><th>Reference</th><th>Amount</th><th>Status</th></tr></thead>
        <tbody>{statement.payments.map((row) => <tr key={row.paymentRef}>
          <td>{row.transactionRef || row.paymentRef}</td><td>{pkr.format(row.amount)}</td>
          <td><StatusBadge value={row.verificationStatus}/></td>
        </tr>)}</tbody>
      </table></div> : <p>No payments submitted for this bill.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="button" className="primary" disabled={downloading || query.isError} onClick={download}>
        {downloading ? 'Preparing PDF…' : 'Download bill PDF'}
      </button>
    </>}
  </section></div>;
}

export function ReceiptPreview({ path, reference, onClose }) {
  const [imageUrl, setImageUrl] = useState('');
  const query = useQuery({
    queryKey: ['dealer-receipt', path], gcTime: 0,
    queryFn: async ({ signal }) => (await api.get(path, { signal, responseType: 'blob' })).data,
  });
  useEffect(() => {
    if (!query.data) return;
    const url = URL.createObjectURL(query.data);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [query.data]);
  return <div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="dealer-receipt-heading">
    <div className="panel-heading"><h2 id="dealer-receipt-heading">Payment receipt</h2>
      <button type="button" className="ghost" autoFocus onClick={onClose}>Close</button>
    </div>
    <p>Reference {reference}</p>
    {query.isPending && <p role="status">Loading receipt…</p>}
    {query.isError && <p role="alert" className="form-error">Could not load the receipt.</p>}
    {imageUrl && <img alt={`Payment receipt for ${reference}`} src={imageUrl} style={{ width: '100%', maxHeight: '65vh', objectFit: 'contain' }}/>}
  </section></div>;
}

export function DealerBandwidthRate() {
  const role = useAuthStore((s) => s.staff?.role);
  const client = useQueryClient();
  const [value, setValue] = useState('');
  const query = useQuery({ queryKey: ['dealer-bandwidth-rate'], enabled: ['admin', 'super_admin'].includes(role),
    queryFn: async () => (await api.get('/dealers/bandwidth-rate')).data });
  const save = useMutation({ mutationFn: () => api.put('/dealers/bandwidth-rate', { rate: Number(value) }),
    onSuccess: () => { setValue(''); void client.invalidateQueries({ queryKey: ['dealer-bandwidth-rate'] }); } });
  if (!['admin', 'super_admin'].includes(role)) return null;
  return <section className="panel">
    <h2>Wholesale bandwidth rate</h2>
    <p>{query.isPending ? 'Loading rate…' : query.data?.rate ? `${pkr.format(query.data.rate)} per Mbps per month` : 'No rate configured.'}</p>
    {role === 'super_admin' && <form className="form-grid" onSubmit={(event) => { event.preventDefault(); if (!save.isPending) save.mutate(); }}>
      <label>Rate per Mbps (PKR)<input required type="number" min="0.01" max="99999" step="0.01" value={value} onChange={(event) => setValue(event.target.value)}/></label>
      <button className="primary" disabled={save.isPending}>Save rate</button>
    </form>}
    {(query.error || save.error) && <p role="alert" className="form-error">{problem(query.error || save.error)}</p>}
  </section>;
}

export function DealerBandwidthPage({ dealerId: staffDealerId } = {}) {
  const staff = useAuthStore((state) => state.staff);
  const dealerId = staffDealerId ?? staff.dealerId;
  const admin = staffDealerId != null;
  const canManage = admin && ['super_admin', 'admin'].includes(staff.role);
  const canSubmit = !admin && ['dealer_owner', 'dealer_admin', 'billing_staff'].includes(staff.role);
  const client = useQueryClient();
  const key = ['dealer-bandwidth', staff.id, dealerId];
  const path = `/dealers/${dealerId}/bandwidth`;
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => (await api.get(path, { signal })).data, refetchInterval: 10_000 });
  const [mbps, setMbps] = useState('');
  const [note, setNote] = useState('');
  const [payment, setPayment] = useState({ billId: '', amount: '', paymentMethod: 'bank_transfer', transactionRef: '' });
  const receiptInput = useRef(null);
  const [receipt, setReceipt] = useState(null);
  const [receiptError, setReceiptError] = useState('');
  const [preview, setPreview] = useState(null);
  const [access, setAccess] = useState({ username: '', email: '', password: '' });
  const [statementBillId, setStatementBillId] = useState(null);
  const action = useMutation({
    mutationFn: async ({ method, url, body, attachment }) => api[method](url, attachment ? { ...body, receipt: await readReceipt(attachment) } : body),
    onSuccess: (_result, { type }) => {
      if (type === 'request') { setMbps(''); setNote(''); }
      if (type === 'payment') {
        setPayment({ billId: '', amount: '', paymentMethod: 'bank_transfer', transactionRef: '' });
        setReceipt(null);
        setReceiptError('');
        if (receiptInput.current) receiptInput.current.value = '';
      }
      if (type === 'access') setAccess({ username: '', email: '', password: '' });
      void client.invalidateQueries({ queryKey: key });
    },
  });
  function send(method, url, body, type, attachment) {
    if (!action.isPending) action.mutate({ method, url, body, type, attachment });
  }
  if (query.isPending) return <LoadingState label="Loading dealer billing"/>;
  if (query.isError) return <ErrorState error={query.error}/>;
  const { dealer, plan, rate, month, nextMonth, requests, bills, payments } = query.data;
  const current = bills.find((bill) => bill.month === month);
  const openBills = bills.filter((bill) => due(bill) > 0);
  const pending = requests.some((request) => request.status === 'pending');
  const scheduled = requests.find((request) => request.status === 'approved' && request.effectiveMonth > month);
  const paymentBill = openBills.find((bill) => String(bill.id) === payment.billId);
  const requested = Number(mbps);
  const difference = requested - (plan?.mbps ?? 0);
  const validRequest = Number.isInteger(requested) && requested >= 1 && requested <= 100000 && difference !== 0;
  const changeLabel = !plan ? 'Request bandwidth plan' : difference > 0 ? 'Request upgrade'
    : difference < 0 && requested ? 'Request downgrade' : 'Request plan change';

  return <>
    {!admin && <PageHeader eyebrow="Dealer portal" title={dealer.businessName} description="Manage your wholesale bandwidth and payments to WANCOM."/>}
    <section className="panel">
      <h2>Bandwidth plan</h2>
      <div className="billing-grid">
        <div><small>Active capacity</small><strong>{plan ? `${plan.mbps} Mbps` : 'Awaiting plan approval'}</strong></div>
        <div><small>Current monthly bill</small><strong>{current ? pkr.format(current.amount) : 'No bill yet'}</strong></div>
        <div><small>Outstanding across bills</small><strong>{pkr.format(openBills.reduce((sum, bill) => sum + due(bill), 0))}</strong></div>
      </div>
      {plan && <p>Active plan rate {pkr.format(plan.unitRate)} per Mbps per month.</p>}
      {current && <p>Current bill due {date.format(new Date(current.dueDate))}.</p>}
      {scheduled && <p>Approved plan of <strong>{scheduled.mbps} Mbps</strong> starts in {scheduled.effectiveMonth} at {pkr.format(scheduled.mbps * Number(scheduled.unitRate))} per month.</p>}
      {plan && <p>Your current month stays fixed. Approved upgrades and downgrades start on the first day of the following month.</p>}
      {canSubmit && <form className="form-grid" onSubmit={(event) => {
        event.preventDefault();
        if (validRequest) send('post', `${path}/requests`, { mbps: requested, note }, 'request');
      }}>
        <label>{plan ? 'New total capacity (Mbps)' : 'Requested capacity (Mbps)'}<input required type="number" min="1" max="100000" step="1" value={mbps} onChange={(event) => setMbps(event.target.value)}/></label>
        <label>Note (optional)<input maxLength={400} value={note} onChange={(event) => setNote(event.target.value)}/></label>
        {!rate && <p>WANCOM has yet to configure a rate.</p>}
        {rate && validRequest && <p>
          {plan && <>{plan.mbps} → {requested} Mbps ({difference > 0 ? '+' : ''}{difference} Mbps). </>}
          Quoted bill {pkr.format(rate)} × {requested} Mbps = <strong>{pkr.format(rate * requested)} per month</strong>.
          {plan && <> Expected start {nextMonth} if approved this month.</>}
        </p>}
        {plan && mbps !== '' && difference === 0 && <p>Enter a different capacity to request a change.</p>}
        <button className="primary" disabled={!rate || !validRequest || pending || Boolean(scheduled) || action.isPending}>{changeLabel}</button>
      </form>}
    </section>

    {canManage && <section className="panel">
      <h2>Dealer login</h2>
      <form className="form-grid" onSubmit={(event) => { event.preventDefault(); send('put', `${path}/access`, access, 'access'); }}>
        <label>Username<input required minLength={3} maxLength={100} value={access.username} onChange={(e) => setAccess({ ...access, username: e.target.value })}/></label>
        <label>Login email<input required type="email" maxLength={160} value={access.email} onChange={(e) => setAccess({ ...access, email: e.target.value })}/></label>
        <label>Temporary password<input required type="password" autoComplete="new-password" minLength={8} maxLength={72} value={access.password} onChange={(e) => setAccess({ ...access, password: e.target.value })}/></label>
        <button className="primary" disabled={action.isPending}>Save dealer login</button>
      </form>
    </section>}

    <section className="panel">
      <h2>Bandwidth requests</h2>
      {requests.length ? <div className="table-wrap"><table>
        <thead><tr><th>Requested Mbps</th><th>Monthly charge</th><th>Status</th><th>Starts</th>{canManage && <th>Decision</th>}</tr></thead>
        <tbody>{requests.map((row) => <tr key={row.id}><td>{row.mbps} Mbps{row.note && <small className="block">{row.note}</small>}</td>
          <td>{pkr.format(row.mbps * Number(row.unitRate))}</td><td><StatusBadge value={row.status}/></td><td>{row.effectiveMonth || '—'}</td>
          {canManage && <td>{row.status === 'pending' && <>
            <button className="ghost" disabled={action.isPending} onClick={() => send('patch', `${path}/requests/${row.id}`, { decision: 'approved' })}>Approve</button>{' '}
            <button className="ghost" disabled={action.isPending} onClick={() => send('patch', `${path}/requests/${row.id}`, { decision: 'rejected' })}>Reject</button>
          </>}</td>}
        </tr>)}</tbody>
      </table></div> : <p>No bandwidth requests yet.</p>}
    </section>

    <section className="panel">
      <h2>Bills and payments</h2>
      {bills.length ? <div className="table-wrap"><table>
        <thead><tr><th>Month</th><th>Capacity</th><th>Due date</th><th>Billed</th><th>Paid</th><th>Balance</th><th>Status</th><th>Statement</th></tr></thead>
        <tbody>{bills.map((bill) => <tr key={bill.id}><td>{bill.month}</td><td>{bill.mbps} Mbps</td><td>{date.format(new Date(bill.dueDate))}</td>
          <td>{pkr.format(bill.amount)}</td><td>{pkr.format(bill.paidAmount)}</td><td>{pkr.format(due(bill))}</td>
          <td><StatusBadge value={due(bill) === 0 ? 'paid' : Number(bill.paidAmount) ? 'partial' : 'unpaid'}/></td>
          <td><button type="button" className="ghost compact" aria-label={`View ${bill.month} bill`}
            onClick={() => setStatementBillId(bill.id)}>View bill</button></td></tr>)}</tbody>
      </table></div> : <p>WANCOM issues a monthly bill after the first plan approval.</p>}

      {canSubmit && openBills.length > 0 && <form className="form-grid" onSubmit={(event) => {
        event.preventDefault();
        if (!receiptError) send('post', `${path}/payments`, { ...payment, billId: Number(payment.billId), amount: Number(payment.amount) }, 'payment', receipt);
      }}>
        <label>Bill<select required value={payment.billId} onChange={(e) => setPayment({ ...payment, billId: e.target.value, amount: '' })}>
          <option value="">Select an unpaid bill</option>{openBills.map((bill) => <option key={bill.id} value={bill.id}>{bill.month} · {pkr.format(due(bill))} due</option>)}
        </select></label>
        <label>Amount (PKR)<input required type="number" min="0.01" max={paymentBill ? due(paymentBill) : undefined} step="0.01" value={payment.amount} onChange={(e) => setPayment({ ...payment, amount: e.target.value })}/></label>
        <label>Method<select value={payment.paymentMethod} onChange={(e) => setPayment({ ...payment, paymentMethod: e.target.value })}><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="cheque">Cheque</option></select></label>
        <label>Receipt / transaction reference number<input required maxLength={200} value={payment.transactionRef} onChange={(e) => setPayment({ ...payment, transactionRef: e.target.value })}/></label>
        <label>Receipt image (optional)<input ref={receiptInput} type="file" accept={receiptTypes.join(',')} aria-describedby="dealer-receipt-help"
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            const invalid = file && (!receiptTypes.includes(file.type) || !file.size || file.size > receiptLimit);
            setReceiptError(invalid ? 'Choose a JPG, PNG or WebP image up to 3 MB.' : '');
            setReceipt(invalid ? null : file);
          }}/>
          <small id="dealer-receipt-help">JPG, PNG or WebP, up to 3 MB.</small>
        </label>
        {receiptError && <p role="alert" className="form-error">{receiptError}</p>}
        <button className="primary" disabled={action.isPending || Boolean(receiptError)}>Submit payment for verification</button>
      </form>}
    </section>

    <section className="panel">
      <h2>Payment history</h2>
      {payments.length ? <div className="table-wrap"><table>
        <thead><tr><th>Reference</th><th>Bill month</th><th>Amount</th><th>Method</th><th>Status</th><th>Receipt</th>{canManage && <th>Verification</th>}</tr></thead>
        <tbody>{payments.map((row) => <tr key={row.id}><td>{row.transactionRef || row.paymentRef}</td><td>{row.forMonth || '—'}</td>
          <td>{pkr.format(row.amount)}</td><td>{row.paymentMethod.replaceAll('_', ' ')}</td><td><StatusBadge value={row.verificationStatus}/></td>
          <td>{row.hasReceipt ? <button type="button" className="ghost compact" onClick={() => setPreview(row)}>View receipt</button> : '—'}</td>
          {canManage && <td>{row.verificationStatus === 'pending' && <>
            <button className="ghost" disabled={action.isPending} onClick={() => send('patch', `/dealers/isp-payments/${row.id}/verify`, { status: 'verified' })}>Verify</button>{' '}
            <button className="ghost" disabled={action.isPending} onClick={() => send('patch', `/dealers/isp-payments/${row.id}/verify`, { status: 'rejected' })}>Reject</button>
          </>}</td>}
        </tr>)}</tbody>
      </table></div> : <p>No payments submitted yet.</p>}
    </section>
    {action.error && <p className="form-error" role="alert">{problem(action.error)}</p>}
    {action.isSuccess && <p role="status">Saved successfully.</p>}
    {preview && <ReceiptPreview path={`${path}/payments/${preview.id}/receipt`}
      reference={preview.transactionRef || preview.paymentRef} onClose={() => setPreview(null)}/>}
    {statementBillId && <BillStatement path={`${path}/bills/${statementBillId}`} accountId={staff.id}
      onClose={() => setStatementBillId(null)}/>}
  </>;
}
