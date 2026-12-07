import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DealerBandwidthPage } from './DealerBandwidthPage.jsx';
import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { DealerCoverage } from '../components/DealerCoverage.jsx';
import { useAuthStore } from '../stores/authStore.js';

export function DealerDetailsPage() {
  const { id } = useParams(); const client = useQueryClient();
  const role = useAuthStore((s) => s.staff?.role);
  const myDealerId = useAuthStore((s) => s.staff?.dealerId);
  const dealerSelf = ['dealer_owner', 'dealer_admin'].includes(role);
  const [branch, setBranch] = useState({ code: '', name: '', city: 'Islamabad', address: '', phone: '' });
  const [area, setArea] = useState({ name: '', city: 'Islamabad', district: '' });
  const allowedId = dealerSelf && myDealerId ? String(myDealerId) : String(id);
  const query = useQuery({
    queryKey: ['dealer', allowedId],
    queryFn: async () => (await api.get(`/dealers/${allowedId}`)).data,
    enabled: Boolean(allowedId),
  });
  const addBranch = useMutation({ mutationFn: () => api.post(`/dealers/${allowedId}/branches`, branch), onSuccess: () => { client.invalidateQueries({ queryKey: ['dealer', allowedId] }); setBranch({ ...branch, code:'', name:'', address:'', phone:'' }); } });
  const addArea = useMutation({ mutationFn: () => api.post(`/dealers/${allowedId}/areas`, area), onSuccess: () => { client.invalidateQueries({ queryKey: ['dealer', allowedId] }); setArea({ ...area, name:'', district:'' }); } });
  // Dealer accounts may open only their own dealer profile.
  if (dealerSelf && myDealerId && Number(id) !== Number(myDealerId)) {
    return <Navigate to={`/dealers/${myDealerId}`} replace />;
  }
  if (query.isLoading) return <LoadingState/>; if (query.error) return <ErrorState error={query.error}/>; const d = query.data;
  return <>{!dealerSelf && <Link className="back" to="/dealers"><ArrowLeft size={15}/>Back to dealers</Link>}<PageHeader eyebrow={dealerSelf ? 'My dealer profile' : 'Dealer profile'} title={d.businessName} description={`${d.ownerName} · ${d.city} · ${d.phone}`}/>
    <DealerBandwidthPage dealerId={Number(allowedId)}/>
    <details className="panel"><summary>Branch and coverage settings</summary>
    <section className="panel"><span className="eyebrow">Coverage</span><h2>Branches and areas</h2><dl><dt>Branches</dt><dd>{d.branches.map((x) => x.name).join(', ') || 'None'}</dd><dt>Areas</dt><dd>{d.areas.map((x) => x.name).join(', ') || 'None'}</dd><dt>Status</dt><dd><StatusBadge value={d.status}/></dd><dt>Credit limit</dt><dd>Rs {Number(d.creditLimit).toLocaleString()}</dd></dl>{['super_admin','admin'].includes(role) && <div className="stack" style={{marginTop:20}}><form className="form-grid" onSubmit={(e)=>{e.preventDefault();addBranch.mutate();}}><label>Branch code<input required value={branch.code} onChange={(e)=>setBranch({...branch,code:e.target.value})}/></label><label>Branch name<input required value={branch.name} onChange={(e)=>setBranch({...branch,name:e.target.value})}/></label><label>City<select value={branch.city} onChange={(e)=>setBranch({...branch,city:e.target.value})}>{['Islamabad','Karachi','Rawalpindi'].map(x=><option key={x}>{x}</option>)}</select></label><button className="ghost">Add branch</button></form><form className="form-grid" onSubmit={(e)=>{e.preventDefault();addArea.mutate();}}><label>Area name<input required value={area.name} onChange={(e)=>setArea({...area,name:e.target.value})}/></label><label>City<select value={area.city} onChange={(e)=>setArea({...area,city:e.target.value})}>{['Islamabad','Karachi','Rawalpindi'].map(x=><option key={x}>{x}</option>)}</select></label><label>District<input value={area.district} onChange={(e)=>setArea({...area,district:e.target.value})}/></label><button className="ghost">Add area</button></form>
      {addBranch.isError || addArea.isError ? <p className="form-error" role="alert">{(addBranch.error || addArea.error).response?.data?.message || 'Could not save branch or area.'}</p> : null}
      <DealerCoverage dealerId={allowedId} areas={d.areas} branches={d.branches} onSave={() => Promise.all([
        client.invalidateQueries({ queryKey: ['dealer', allowedId] }),
        client.invalidateQueries({ queryKey: ['public-connection-options'] }),
      ])}/>
    </div>}</section>
    </details>
  </>;
}
