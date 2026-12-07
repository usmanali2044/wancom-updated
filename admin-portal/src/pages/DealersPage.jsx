import { PhoneInput } from '../components/PhoneInput.jsx';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Building2, Plus } from 'lucide-react';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useAuthStore } from '../stores/authStore.js';
import { isDealerRole } from '../lib/access.js';
import { DealerBandwidthRate } from './DealerBandwidthPage.jsx';
import { DealerReviewQueue } from './DealerReviewQueue.jsx';

const pkr = new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' });
const blank = { businessName: '', ownerName: '', phone: '', email: '', username: '', password: '', city: 'Islamabad', dueDateDay: 10 };
export function DealersPage() {
  const role = useAuthStore((s) => s.staff?.role);
  const dealerId = useAuthStore((s) => s.staff?.dealerId);
  const client = useQueryClient();
  const [show, setShow] = useState(false);
  const [form, setForm] = useState(blank);
  const [creation, setCreation] = useState(null);
  const dealers = useQuery({
    queryKey: ['dealers'],
    queryFn: async () => (await api.get('/dealers')).data,
    enabled: !isDealerRole(role),
    refetchInterval: 10_000,
  });
  const create = useMutation({ mutationFn: () => {
    const { username, password, ...dealer } = form;
    return api.post('/dealers', { ...dealer, commissionValue: 0, dueDateDay: Number(form.dueDateDay), access: { username, password, email: dealer.email } });
  }, onSuccess: ({ data }) => {
    client.invalidateQueries({ queryKey: ['dealers'] });
    setCreation(data.welcomeEmail?.status);
    setShow(false);
    setForm(blank);
  } });
  // Dealer portal users should never browse the multi-dealer directory.
  if (isDealerRole(role) && dealerId) return <Navigate to={`/dealers/${dealerId}`} replace />;
  if (dealers.isLoading) return <LoadingState/>;
  if (dealers.error) return <ErrorState error={dealers.error}/>;
  const canManage = ['super_admin', 'admin'].includes(role);
  return <>
    <PageHeader eyebrow="Dealer management" title="Dealers" description="Manage dealer logins, bandwidth requests, monthly bills and payments." actions={canManage ? <button className="primary" onClick={() => { setCreation(null); create.reset(); setShow(true); }}><Plus size={17}/>Add dealer</button> : null}/>
    {creation && <p role="status">Dealer created. {creation === 'sent' ? 'Login credentials emailed.'
      : creation === 'not_configured' ? 'Email delivery is not configured.'
      : 'Email delivery could not be confirmed.'}</p>}
    <div className="metric-grid">
      <article className="metric teal"><div><span>Total dealers</span><strong>{dealers.data.length}</strong></div><Building2/></article>
      <article className="metric green"><div><span>Active</span><strong>{dealers.data.filter((d) => d.status === 'active').length}</strong></div></article>
      <article className="metric amber"><div><span>Pending bandwidth requests</span><strong>{dealers.data.reduce((sum, d) => sum + (d.bandwidth?.pending ?? 0), 0)}</strong></div></article>
      <article className="metric navy"><div><span>Bandwidth outstanding</span><strong>{pkr.format(dealers.data.reduce((sum, d) => sum + Number(d.bandwidth?.balance ?? 0), 0))}</strong></div></article>
    </div>
    <DealerReviewQueue/>
    <div className="table-wrap"><table><thead><tr><th>Dealer</th><th>Owner</th><th>City</th><th>Capacity</th><th>Current bill</th><th>Outstanding</th><th>Requests</th><th>Status</th></tr></thead><tbody>
      {dealers.data.map((d) => <tr key={d.id}><td className="person"><Link to={`/dealers/${d.id}`}><strong>{d.businessName}</strong></Link></td><td>{d.ownerName}<small className="block">{d.phone}</small></td><td>{d.city}</td>
        <td>{d.bandwidth?.mbps ? `${d.bandwidth.mbps} Mbps` : '—'}</td>
        <td>{d.bandwidth?.currentBill == null ? '—' : pkr.format(d.bandwidth.currentBill)}</td>
        <td>{pkr.format(d.bandwidth?.balance ?? 0)}</td><td>{d.bandwidth?.pending ? <Link to={`/dealers/${d.id}`}>Review pending</Link> : '—'}</td>
        <td><StatusBadge value={d.status}/></td></tr>)}
    </tbody></table>{!dealers.data.length && <div className="table-footer">No dealers created yet.</div>}</div>
    <DealerBandwidthRate/>
    {show && <div className="modal-backdrop"><form className="modal" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}><div className="panel-heading"><div><span className="eyebrow">Dealer account</span><h2>New dealer</h2></div><button type="button" className="ghost" onClick={() => setShow(false)}>Close</button></div><div className="form-grid">
      <label>Business name<input required value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })}/></label>
      <label>Owner name<input required value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })}/></label><label>Phone<PhoneInput required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })}/></label>
      <label>Login email<input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })}/></label><label>City<select value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })}>{['Islamabad','Karachi','Rawalpindi'].map((x) => <option key={x}>{x}</option>)}</select></label>
      <label>Login username<input required minLength={3} maxLength={100} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })}/></label>
      <label>Temporary password<input required type="password" autoComplete="new-password" minLength={8} maxLength={72} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })}/></label>
      <label>Monthly due day<input required type="number" min="1" max="28" value={form.dueDateDay} onChange={(e) => setForm({ ...form, dueDateDay: e.target.value })}/></label>
    </div>{create.error && <div className="form-error">{create.error.response?.data?.message || create.error.message}</div>}<button className="primary wide" disabled={create.isPending}>Create dealer</button></form></div>}
  </>;
}
