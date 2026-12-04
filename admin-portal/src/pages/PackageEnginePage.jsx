import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { ConnectionCoverageNotice } from '../components/ConnectionCoverageNotice.jsx';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useAuthStore } from '../stores/authStore.js';
import { OpsLedger } from '../components/OpsLedger.jsx';
import { formatCount } from './opsModel.js';

const KBPS_PER_MBPS = 1024;
const MIN_SPEED_MBPS = 1 / KBPS_PER_MBPS;
const formatMbps = (kbps) => Number((kbps / KBPS_PER_MBPS).toFixed(3));

export function PackageEnginePage() {
  const me = useAuthStore((state) => state.staff);
  const canConfigure = ['super_admin', 'admin'].includes(me?.role);
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState(null);
  const [retirementStatus, setRetirementStatus] = useState('');
  const packages = useQuery({ queryKey: ['package-engine', 'packages'], queryFn: async () => (await api.get('/package-engine/packages')).data });
  const addons = useQuery({ queryKey: ['package-engine', 'addons'], queryFn: async () => (await api.get('/package-engine/addons')).data });
  const discounts = useQuery({ queryKey: ['package-engine', 'discounts'], queryFn: async () => (await api.get('/package-engine/discounts')).data });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['package-engine'] });
    queryClient.invalidateQueries({ queryKey: ['public-connection-options'] });
  };
  if (packages.isLoading || addons.isLoading || discounts.isLoading) return <LoadingState/>;
  if (packages.error || addons.error || discounts.error) return <ErrorState error={packages.error || addons.error || discounts.error}/>;

  return <>
    <PageHeader eyebrow="Package and add-on engine" title="Services catalogue" description="Configure speeds, prices, installation charges, additional services, and package-specific discounts."/>
    {canConfigure && <ConnectionCoverageNotice/>}
    <OpsLedger tiles={[
      { id: 'packages', label: 'Packages', value: formatCount(packages.data.length), baseline: 'in the catalogue' },
      { id: 'sale', label: 'On sale', value: formatCount(packages.data.filter((pkg) => pkg.isActive && !pkg.retiredAt).length) },
      { id: 'addons', label: 'Add-ons', value: formatCount(addons.data.length) },
      { id: 'discounts', label: 'Discounts', value: formatCount(discounts.data.filter((discount) => discount.isActive).length), baseline: 'active' },
    ]}/>
    <section className="ops-rank">
      <header><h2>Subscribers by package</h2><strong>{formatCount(packages.data.reduce((sum, pkg) => sum + (pkg._count?.customers || 0), 0))}</strong></header>
      <ul>
        {[...packages.data].sort((a, b) => (b._count?.customers || 0) - (a._count?.customers || 0)).map((pkg) => {
          const count = pkg._count?.customers || 0;
          const whole = Math.max(...packages.data.map((item) => item._count?.customers || 0), 1);
          return <li key={pkg.id}><span>{pkg.name}</span><strong>{formatCount(count)}</strong><i style={{ width: `${(count / whole) * 100}%` }}/></li>;
        })}
      </ul>
    </section>
    <section className="panel" style={{ marginBottom: 18 }}>
      <div className="panel-heading"><div><span className="eyebrow">Internet packages</span><h2>Speed and pricing</h2></div>{canConfigure && <button className="primary" onClick={() => setDialog('package')}><Plus size={16}/>New package</button>}</div>
      <div className="table-wrap"><table><thead><tr><th>Package</th><th>Download / upload</th><th>Monthly price</th><th>Installation</th><th>Customers</th><th>Status</th>{canConfigure && <th>Action</th>}</tr></thead><tbody>{packages.data.map((pkg) =>
        <tr key={pkg.id}>
          <td><strong>{pkg.name}</strong></td><td>{formatMbps(pkg.downloadKbps)} / {formatMbps(pkg.uploadKbps)} Mbps</td>
          <td>Rs {pkg.pricePkr}</td><td>Rs {pkg.installationFeePkr}</td><td>{pkg._count?.customers || 0}</td>
          <td><StatusBadge value={pkg.retiredAt ? 'retired' : pkg.isActive ? 'active' : 'disabled'}/></td>
          {canConfigure && <td>{pkg.retiredAt ? '—' : <>
            <button className="ghost compact" onClick={() => setDialog({ type: 'package', item: pkg })}><Pencil size={14}/>Edit</button>{' '}
            <button className="ghost compact" onClick={() => { setRetirementStatus(''); setDialog({ type: 'retire', item: pkg }); }}><Trash2 size={14}/>Delete</button>
          </>}</td>}
        </tr>
      )}</tbody></table></div>
      {retirementStatus && <p role="status">{retirementStatus}</p>}
    </section>
    <div className="detail-grid">
      <section className="panel"><div className="panel-heading"><div><span className="eyebrow">Additional services</span><h2>Add-ons</h2></div>{canConfigure && <button className="ghost" onClick={() => setDialog('addon')}><Plus size={15}/>Add</button>}</div>
        <div className="location-list catalog-list">{addons.data.map((addon) => <article key={addon.code}><div className="catalog-copy"><strong>{addon.name}</strong><small>{addon.description || addon.code}</small></div><strong className="catalog-price">Rs {addon.pricePkr}</strong><StatusBadge value={addon.isActive ? 'active' : 'disabled'}/>{canConfigure && <CatalogActions type="addon" item={addon} onSelect={setDialog}/>}</article>)}</div>
      </section>
      <section className="panel"><div className="panel-heading"><div><span className="eyebrow">Package offers</span><h2>Discounts</h2></div>{canConfigure && <button className="ghost" onClick={() => setDialog('discount')}><Plus size={15}/>Add</button>}</div>
        <div className="location-list catalog-list">{discounts.data.map((discount) => <article key={discount.id}><div className="catalog-copy"><strong>{discount.name}</strong><small>{discount.package.name}</small></div><strong className="catalog-price">{discount.type === 'percentage' ? `${discount.value}%` : `Rs ${discount.value}`}</strong><StatusBadge value={discount.isActive ? 'active' : 'disabled'}/>{canConfigure && <CatalogActions type="discount" item={discount} onSelect={setDialog}/>}</article>)}</div>
      </section>
    </div>
    {(dialog === 'package' || dialog?.type === 'package') && <PackageForm item={dialog?.item} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refresh(); }}/>}
    {dialog?.type === 'retire' && <RetirePackageForm item={dialog.item} onClose={() => setDialog(null)} onRetired={(result) => {
      setRetirementStatus(result.changed
        ? `Package retired. Notices queued: ${result.queued}.${result.skipped ? ` Customers without a valid email: ${result.skipped}.` : ''}`
        : 'This package is already retired.');
      setDialog(null);
      refresh();
      queryClient.invalidateQueries({ queryKey: ['public-connection-options'] });
    }}/>}
    {(dialog === 'addon' || dialog?.type === 'addon') && <AddonForm item={dialog?.item} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refresh(); }}/>}
    {(dialog === 'discount' || dialog?.type === 'discount') && <DiscountForm item={dialog?.item} packages={packages.data} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refresh(); }}/>}
    {dialog?.type === 'delete-catalog-item' && <DeleteCatalogItem dialog={dialog} onClose={() => setDialog(null)}
      onDeleted={() => { setDialog(null); refresh(); }}/>}
  </>;
}

function CatalogActions({ type, item, onSelect }) {
  return <div className="catalog-actions">
    <button className="ghost catalog-edit" aria-label={`Edit ${item.name}`} onClick={() => onSelect({ type, item })}><Pencil size={14}/>Edit</button>
    <button className="ghost catalog-edit" aria-label={`Delete ${item.name}`} onClick={() => onSelect({ type: 'delete-catalog-item', kind: type, item })}><Trash2 size={14}/>Delete</button>
  </div>;
}

function ModalShell({ title, children, onClose, onSubmit, error, submitLabel = 'Save', busy = false }) {
  return <div className="modal-backdrop"><form className="modal" onSubmit={onSubmit}>
    <div className="panel-heading"><div><span className="eyebrow">Configuration</span><h2>{title}</h2></div>
      <button type="button" className="ghost" onClick={onClose} disabled={busy}>Close</button>
    </div>
    {children}{error && <div className="form-error" role="alert">{error}</div>}
    <button className="primary wide" disabled={busy}>{submitLabel}</button>
  </form></div>;
}

function DeleteCatalogItem({ dialog, onClose, onDeleted }) {
  const { item, kind } = dialog;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const label = kind === 'addon' ? 'add-on' : 'discount';
  const path = kind === 'addon' ? `addons/${encodeURIComponent(item.code)}` : `discounts/${item.id}`;

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.delete(`/package-engine/${path}`);
      onDeleted();
    } catch (error) {
      setError(error.response?.data?.message || `Could not delete the ${label}. Try again.`);
      setBusy(false);
    }
  }

  return <ModalShell title={`Delete ${label}`} onClose={onClose} onSubmit={submit}
    error={error} busy={busy} submitLabel={busy ? 'Deleting…' : `Delete ${label}`}>
    <p>Delete <strong>{item.name}</strong> from the catalogue?</p>
    <p>Items linked to customers or service requests are protected.</p>
  </ModalShell>;
}

function RetirePackageForm({ item, onClose, onRetired }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data } = await api.delete(`/package-engine/packages/${item.id}`);
      onRetired(data);
    } catch (error) {
      setError(error.response?.data?.message || 'Could not retire the package. Try again.');
      setBusy(false);
    }
  }

  return <ModalShell title="Retire internet package" onClose={onClose} onSubmit={submit}
    error={error} submitLabel={busy ? 'Retiring…' : 'Retire package'} busy={busy}>
    <p><strong>{item.name}</strong> will close to new subscriptions. Current subscribers can keep and renew it. Once they switch plans, they cannot switch back.</p>
    <p>WANCOM will email current subscribers with a valid email address.</p>
  </ModalShell>;
}
function PackageForm({ item, onClose, onSaved }) {
  const [form, setForm] = useState(() => item ? {
    name: item.name,
    downloadMbps: item.downloadKbps / KBPS_PER_MBPS,
    uploadMbps: item.uploadKbps / KBPS_PER_MBPS,
    pricePkr: item.pricePkr,
    installationFeePkr: item.installationFeePkr,
    isActive: item.isActive,
  } : {
    name: '',
    downloadMbps: 10,
    uploadMbps: 10,
    pricePkr: 1500,
    installationFeePkr: 2000,
    isActive: true,
  });
  const [error, setError] = useState('');

  function update(field, value) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    const { downloadMbps, uploadMbps, ...fields } = form;
    const payload = {
      ...fields,
      downloadKbps: Math.round(Number(downloadMbps) * KBPS_PER_MBPS),
      uploadKbps: Math.round(Number(uploadMbps) * KBPS_PER_MBPS),
    };

    try {
      if (item) await api.patch(`/package-engine/packages/${item.id}`, payload);
      else await api.post('/package-engine/packages', payload);
      onSaved();
    } catch (error) {
      setError(error.response?.data?.message || error.message);
    }
  }

  return <ModalShell title={item ? 'Edit internet package' : 'New internet package'} onClose={onClose} onSubmit={submit} error={error}>
    <div className="form-grid">
      <label>Name<input required value={form.name} onChange={(event) => update('name', event.target.value)}/></label>
      <label>Download (Mbps)<input required type="number" min={MIN_SPEED_MBPS} step="any" value={form.downloadMbps} onChange={(event) => update('downloadMbps', event.target.value)}/></label>
      <label>Upload (Mbps)<input required type="number" min={MIN_SPEED_MBPS} step="any" value={form.uploadMbps} onChange={(event) => update('uploadMbps', event.target.value)}/></label>
      <label>Monthly price (PKR)<input required type="number" value={form.pricePkr} onChange={(event) => update('pricePkr', event.target.value)}/></label>
      <label>Installation fee (PKR)<input required type="number" value={form.installationFeePkr} onChange={(event) => update('installationFeePkr', event.target.value)}/></label>
      <label><input type="checkbox" checked={form.isActive} onChange={(event) => update('isActive', event.target.checked)}/> Available to customers</label>
    </div>
  </ModalShell>;
}
function AddonForm({ item, onClose, onSaved }) { const [form,setForm]=useState(item ? {name:item.name,description:item.description||'',pricePkr:item.pricePkr,isActive:item.isActive} : {code:'',name:'',description:'',pricePkr:0,isActive:true});const[error,setError]=useState('');async function submit(e){e.preventDefault();try{item ? await api.patch(`/package-engine/addons/${item.code}`,form) : await api.post('/package-engine/addons',form);onSaved();}catch(x){setError(x.response?.data?.message||x.message)}}return <ModalShell title={item?'Edit additional service':'New additional service'} onClose={onClose} onSubmit={submit} error={error}><div className="form-grid">{!item&&<label>Code<input required placeholder="tv_cable" value={form.code} onChange={(e)=>setForm({...form,code:e.target.value})}/></label>}<label>Name<input required placeholder="TV Cable" value={form.name} onChange={(e)=>setForm({...form,name:e.target.value})}/></label><label>Description<input value={form.description} onChange={(e)=>setForm({...form,description:e.target.value})}/></label><label>Monthly price<input required type="number" value={form.pricePkr} onChange={(e)=>setForm({...form,pricePkr:e.target.value})}/></label><label><input type="checkbox" checked={form.isActive} onChange={(e)=>setForm({...form,isActive:e.target.checked})}/> Available to customers</label></div></ModalShell> }
function DiscountForm({ item, packages, onClose, onSaved }) { const [form,setForm]=useState(item ? {packageId:item.packageId,name:item.name,type:item.type,value:item.value,isActive:item.isActive} : {packageId:packages[0]?.id||'',name:'',type:'percentage',value:10,isActive:true});const[error,setError]=useState('');async function submit(e){e.preventDefault();try{item ? await api.patch(`/package-engine/discounts/${item.id}`,form) : await api.post('/package-engine/discounts',form);onSaved();}catch(x){setError(x.response?.data?.message||x.message)}}return <ModalShell title={item?'Edit package discount':'New package discount'} onClose={onClose} onSubmit={submit} error={error}><div className="form-grid"><label>Package<select disabled={Boolean(item)} value={form.packageId} onChange={(e)=>setForm({...form,packageId:Number(e.target.value)})}>{packages.map((p)=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Offer name<input required value={form.name} onChange={(e)=>setForm({...form,name:e.target.value})}/></label><label>Type<select value={form.type} onChange={(e)=>setForm({...form,type:e.target.value})}><option value="percentage">Percentage</option><option value="fixed">Fixed PKR</option></select></label><label>Value<input required type="number" value={form.value} onChange={(e)=>setForm({...form,value:e.target.value})}/></label><label><input type="checkbox" checked={form.isActive} onChange={(e)=>setForm({...form,isActive:e.target.checked})}/> Active package offer</label></div></ModalShell> }
