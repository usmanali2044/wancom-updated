import { PhoneInput } from '../components/PhoneInput.jsx';
import { CnicInput } from '../components/CnicInput.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, UserPlus } from 'lucide-react';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useAuthStore } from '../stores/authStore.js';
import { canChangeSubscriberStatus } from '../lib/access.js';
import { CityLabel } from '../components/CityMark.jsx';
import { FilterBar } from '../components/FilterBar.jsx';
import { OpsLedger } from '../components/OpsLedger.jsx';
import { formatCount, present } from './opsModel.js';

const cities = ['Islamabad', 'Karachi', 'Rawalpindi'];
const statuses = ['active', 'expired', 'suspended'];
const paidThroughDate = new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', dateStyle: 'medium' });

function mbpsLabel(pkg) {
  if (!pkg) return 'Unassigned';
  const down = pkg.downloadMbps ?? Math.round(Number(pkg.downloadKbps || 0) / 1024);
  return `${down} Mbps · ${pkg.name}`;
}

export function CustomersPage() {
  const [search, setSearch] = useSearchParams();
  const [searchText, setSearchText] = useState('');
  const [show, setShow] = useState(false);
  const [submission, setSubmission] = useState(null);
  const staff = useAuthStore((state) => state.staff);
  const availableCities = staff?.role === 'manager'
    ? cities.filter((city) => staff.locations.some((location) => location.isActive && location.city === city))
    : cities;
  const requestedStatus = search.get('status');
  const requestedCity = search.get('city');
  const filters = {
    search: searchText,
    status: statuses.includes(requestedStatus) ? requestedStatus : '',
    city: availableCities.includes(requestedCity) ? requestedCity : '',
  };
  const requestedPage = Number(search.get('page'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  function writeFilters(status, city, nextPage = 1) {
    if (status === filters.status && city === filters.city && nextPage === page) return;
    setSearch({ ...(status ? { status } : {}), ...(city ? { city } : {}), ...(nextPage > 1 ? { page: String(nextPage) } : {}) }, { replace: true });
  }
  function setFilters({ search: nextText, status, city }) {
    setSearchText(nextText);
    writeFilters(status, city);
  }
  const queryClient = useQueryClient();
  const canCreate = ['super_admin', 'admin', 'dealer_owner', 'dealer_admin'].includes(staff?.role);
  const canChangeStatus = canChangeSubscriberStatus(staff);
  const query = useQuery({
    queryKey: ['customers', filters, page],
    queryFn: async () => (await api.get('/customers', { params: { ...filters, page } })).data,
  });
  const health = useQuery({
    queryKey: ['dashboard', 'customer-ledger', staff.id, filters.city],
    placeholderData: keepPreviousData,
    queryFn: async () => (await api.get('/dashboard', { params: { days: 30, ...(filters.city ? { city: filters.city } : {}) } })).data,
  });
  const ledger = health.data ? present(health.data) : null;
  const statusMutation = useMutation({
    mutationFn: ({ id, status }) => api.patch(`/customers/${id}/status`, { status, reason: 'admin_portal' }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['customers'] }); queryClient.invalidateQueries({ queryKey: ['dashboard'] }); },
  });

  return <>
    <PageHeader eyebrow="Subscriber operations" title="Customers" description="Review subscriber plans, service status and paid expiry dates."
      actions={canCreate && <button className="primary" onClick={() => setShow(true)}><UserPlus size={17}/>New customer</button>}/>
    {ledger && <OpsLedger stale={health.isFetching && health.isPlaceholderData} tiles={ledger.tiles.filter((tile) => tile.id !== 'feedback').map((tile) => {
      const statusTile = ['active', 'expired', 'suspended'].includes(tile.id);
      return {
        ...tile,
        value: formatCount(tile.value),
        pressed: statusTile ? filters.status === tile.id : false,
        onSelect: statusTile ? () => setFilters({ ...filters, status: filters.status === tile.id ? '' : tile.id }) : undefined,
      };
    })}/>}
    {statusMutation.isError && <p className="form-error" role="alert">{statusMutation.error.response?.data?.message || 'Could not update service status.'}</p>}
    <section className="ops-board">
    <FilterBar groups={[
      { label: 'City', value: filters.city, onChange: (city) => setFilters({ ...filters, city }), options: [{ value: '', label: staff?.role === 'manager' ? 'Assigned' : 'All' }, ...availableCities.map((city) => ({ value: city, label: city }))] },
      { label: 'Status', value: filters.status, onChange: (status) => setFilters({ ...filters, status }), options: [{ value: '', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'expired', label: 'Expired' }, { value: 'suspended', label: 'Suspended' }] },
    ]}>
      <label className="search"><Search size={17} aria-hidden="true"/><input aria-label="Search customers" placeholder="Search name, username, phone or full CNIC" value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })}/></label>
    </FilterBar>
    {query.isLoading ? <LoadingState/> : query.error ? <ErrorState error={query.error}/> :
      <div className="table-wrap" role="region" aria-label="Customer records" tabIndex={0}><table><thead><tr><th>Customer</th><th>CNIC / contact</th><th>City</th><th>Mbps package</th><th>Service</th><th>Paid expiry (PKT)</th>{canChangeStatus && <th>Action</th>}</tr></thead><tbody>
        {query.data.items.map((customer) => <tr key={customer.id}>
          <td><Link className="person" to={`/customers/${customer.id}`}><strong>{customer.fullName}</strong><small>@{customer.username}</small></Link></td>
          <td className="person"><strong>{customer.cnic || '—'}</strong><small>{customer.email || customer.phone || 'No contact'}</small></td>
          <td>{customer.city ? <CityLabel city={customer.city} size={16} /> : '—'}</td>
          <td>{mbpsLabel(customer.package)}</td>
          <td><StatusBadge value={customer.status}/></td><td>{customer.expiresAt ? paidThroughDate.format(new Date(customer.expiresAt)) : '—'}</td>
          {canChangeStatus && <td><select className="compact" aria-label={`Service status for ${customer.fullName}`} value={customer.status} disabled={statusMutation.isPending} onChange={(event) => statusMutation.mutate({ id: customer.id, status: event.target.value })}><option value="active">Activate</option><option value="expired">Expire</option><option value="suspended">Suspend</option></select></td>}
        </tr>)}
      </tbody></table>
      {!query.data.items.length && <div className="table-footer">{page > 1 ? 'No customers on this page.' : 'No customers match these filters.'}</div>}
      <div className="table-footer subscriber-pagination">
        <span>{query.data.total} {query.data.total === 1 ? 'customer' : 'customers'}{query.data.pages > 1 ? ` · Page ${page} of ${query.data.pages}` : ''}</span>
        {(query.data.pages > 1 || page > 1) && <div>
          <button type="button" className="ghost" disabled={page <= 1} onClick={() => writeFilters(filters.status, filters.city, Math.max(1, Math.min(page - 1, query.data.pages)))}>Previous</button>
          <button type="button" className="ghost" disabled={page >= query.data.pages} onClick={() => writeFilters(filters.status, filters.city, page + 1)}>Next</button>
        </div>}
      </div></div>}
    </section>
    {submission && <p role="status">Application submitted. <Link to="/connection-requests">Open Connection Requests</Link> · {submission}</p>}
    {show && <CustomerForm onClose={() => setShow(false)} onSaved={(result) => {
      setShow(false);
      if (result.reference) {
        setSubmission(result.reference);
        for (const key of ['connection-requests', 'connection-summary', 'dashboard']) {
          queryClient.invalidateQueries({ queryKey: [key] });
        }
      } else {
        queryClient.invalidateQueries({ queryKey: ['customers'] });
      }
    }}/>}
  </>;
}

function CustomerForm({ onClose, onSaved }) {
  const staff = useAuthStore((state) => state.staff);
  const needsManager = ['super_admin', 'admin'].includes(staff?.role) || staff?.role === 'manager' && !staff.dealerId;
  const previousSubmission = useRef(null);
  const [form, setForm] = useState({
    password: '',
    fullName: '',
    cnic: '',
    phone: '',
    email: '',
    address: '',
    status: 'active',
    packageId: '',
    managerId: '',
    areaId: '',
    city: '',
    dealerId: '',
    branchId: '',
  });
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const options = useQuery({
    queryKey: ['customer-onboarding-options'],
    queryFn: async () => (await api.get('/customers/onboarding-options')).data,
  });

  const managers = options.data?.managers || [];
  const packages = options.data?.packages || [];
  const dealers = options.data?.dealers || [];
  const selectedManager = useMemo(
    () => managers.find((row) => String(row.id) === String(form.managerId)) || null,
    [managers, form.managerId],
  );
  const selectedPackage = useMemo(
    () => packages.find((row) => String(row.id) === String(form.packageId)) || null,
    [packages, form.packageId],
  );
  const areas = selectedManager?.areas
    || (form.dealerId
      ? (dealers.find((d) => String(d.id) === String(form.dealerId))?.areas || []).filter((a) => !form.branchId || String(a.branchId) === String(form.branchId))
      : []);
  const onboardingCities = options.data?.cities || [...new Set(managers.map((m) => m.city).filter(Boolean))].sort();
  const cityManagers = managers.filter((m) => m.city === form.city);
  const [saving, setSaving] = useState(false);
  const selectedArea = areas.find((row) => String(row.id) === String(form.areaId)) || null;


  useEffect(() => {
    if (needsManager || form.dealerId || !dealers.length) return;
    const first = dealers[0];
    const branch = first.branches?.[0];
    const area = first.areas?.find((row) => row.branchId === branch?.id) || first.areas?.[0];
    setForm((prev) => ({
      ...prev,
      city: first.city || '',
      dealerId: String(first.id),
      branchId: branch ? String(branch.id) : '',
      areaId: area ? String(area.id) : '',
    }));
  }, [needsManager, dealers, form.dealerId]);

  function applyManager(managerId) {
    const manager = managers.find((row) => String(row.id) === String(managerId));
    setForm((prev) => ({
      ...prev,
      managerId: String(managerId),
      city: manager?.city || '',
      dealerId: manager?.dealerId ? String(manager.dealerId) : '',
      branchId: manager?.branchId ? String(manager.branchId) : '',
      areaId: '',
    }));
  }

  function validate() {
    const next = {};
    if (!form.fullName.trim()) next.fullName = 'Full name is required';
    if (!/^\d{5}-\d{7}-\d$/.test(form.cnic.trim())) next.cnic = 'Enter all 13 digits';
    if (!needsManager && form.password.length < 6) next.password = 'Minimum 6 characters';
    if (!/^03[0-9]{9}$/.test(form.phone)) next.phone = 'Enter an 11-digit mobile number starting with 03.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = 'Valid email required';
    if (needsManager && form.address.trim().length < 8) next.address = 'Enter the full installation address.';
    if (!form.packageId) next.packageId = 'Mbps package is required';
    if (needsManager && !form.city) next.city = 'Select a city';
    if (needsManager && !form.managerId) next.managerId = 'Assign a city manager';
    if (!form.areaId) next.areaId = 'Manager area is required';
    if (!needsManager && !form.dealerId) next.dealerId = 'Dealer is required';
    if (!form.branchId) next.branchId = 'Branch is required';
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (saving || !validate()) return;
    setSaving(true);
    try {
      const payload = {
        ...(!needsManager && { password: form.password, status: form.status }),
        fullName: form.fullName,
        cnic: form.cnic,
        phone: form.phone,
        email: form.email,
        address: form.address,
        packageId: Number(form.packageId),
        managerId: form.managerId ? Number(form.managerId) : undefined,
        areaId: Number(form.areaId),
        city: form.city,
        dealerId: needsManager ? null : Number(form.dealerId),
        branchId: Number(form.branchId),
      };
      if (needsManager) {
        const signature = JSON.stringify(payload);
        if (previousSubmission.current?.signature !== signature) {
          previousSubmission.current = { signature, key: crypto.randomUUID() };
        }
        payload.submissionKey = previousSubmission.current.key;
      }
      const { data } = await api.post('/customers', payload);
      onSaved(data);
    } catch (failure) {
      setError(failure.response?.data?.errors?.[0]?.message || failure.response?.data?.message || failure.message);
    } finally { setSaving(false); }
  }

  if (options.isLoading) {
    return <div className="modal-backdrop"><div className="modal"><LoadingState/></div></div>;
  }
  if (options.error) {
    return <div className="modal-backdrop"><div className="modal"><ErrorState error={options.error}/><button type="button" className="ghost" onClick={onClose}>Close</button></div></div>;
  }

  return <div className="modal-backdrop"><form className="modal" onSubmit={submit}>
    <div className="panel-heading"><div><span className="eyebrow">{needsManager ? 'Connection application' : 'Create account'}</span><h2>New customer</h2></div><button type="button" className="ghost" onClick={onClose}>Close</button></div>
    <p className="muted">{needsManager ? 'The selected branch will review the application. Service starts after installation and full payment of the first invoice.' : 'Choose a package and an area in your dealer branch.'}</p>
    <div className="form-grid">
      <label>Full name<input required value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })}/>{fieldErrors.fullName && <small className="form-error">{fieldErrors.fullName}</small>}</label>
      <label>CNIC<CnicInput required value={form.cnic} onChange={(cnic) => setForm({ ...form, cnic })}/>{fieldErrors.cnic && <small className="form-error">{fieldErrors.cnic}</small>}</label>
      {!needsManager && <label>Temporary password<input required minLength="6" maxLength={72} type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })}/>{fieldErrors.password && <small className="form-error">{fieldErrors.password}</small>}</label>}
      <label>Phone<PhoneInput mobile required value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })}/>{fieldErrors.phone && <small className="form-error">{fieldErrors.phone}</small>}</label>
      <label>Email<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })}/>{fieldErrors.email && <small className="form-error">{fieldErrors.email}</small>}<small>The app username is the part before @.</small></label>
      <label>Installation address<input required={needsManager} minLength={needsManager ? 8 : undefined} maxLength={needsManager ? 400 : undefined} value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })}/>{fieldErrors.address && <small className="form-error">{fieldErrors.address}</small>}</label>
      {!needsManager && <label>Service status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="active">Active / paid</option><option value="expired">Expired / unpaid</option><option value="suspended">Suspended</option></select></label>}

      <label>Mbps package<select required value={form.packageId} onChange={(event) => setForm({ ...form, packageId: event.target.value })}>
        <option value="">Select speed package</option>
        {packages.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.label || mbpsLabel(pkg)}</option>)}
      </select>{fieldErrors.packageId && <small className="form-error">{fieldErrors.packageId}</small>}</label>

      {needsManager && <label>City<select required value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value, managerId: '', branchId: '', areaId: '', dealerId: '' })}>
        <option value="">Select city</option>{onboardingCities.map((city) => <option key={city} value={city}>{city}</option>)}
      </select>{fieldErrors.city && <small className="form-error">{fieldErrors.city}</small>}</label>}
      {needsManager ? (
        <label>Assign to manager<select required value={form.managerId} disabled={!form.city} onChange={(event) => applyManager(event.target.value)}>
          <option value="">Select city manager</option>
          {cityManagers.map((manager) => <option key={manager.id} value={manager.id}>{manager.label}</option>)}
        </select>{fieldErrors.managerId && <small className="form-error">{fieldErrors.managerId}</small>}</label>
      ) : (
        <label>Dealer<select required value={form.dealerId} onChange={(event) => {
          const dealer = dealers.find((row) => String(row.id) === event.target.value);
          const branch = dealer?.branches?.[0];
          const area = dealer?.areas?.find((row) => row.branchId === branch?.id) || dealer?.areas?.[0];
          setForm({
            ...form,
            dealerId: event.target.value,
            city: dealer?.city || '',
            branchId: branch ? String(branch.id) : '',
            areaId: area ? String(area.id) : '',
          });
        }}>
          {dealers.map((dealer) => <option key={dealer.id} value={dealer.id}>{dealer.businessName} · {dealer.city}</option>)}
        </select></label>
      )}

      <label>Coverage area<select required disabled={needsManager && !selectedManager} value={form.areaId} onChange={(event) => setForm({ ...form, areaId: event.target.value })}>
        <option value="">Select area</option>
        {areas.map((area) => <option key={area.id} value={area.id}>{area.name}{area.city ? ` · ${area.city}` : ''}</option>)}
      </select>{fieldErrors.areaId && <small className="form-error">{fieldErrors.areaId}</small>}</label>
    </div>

    <section className="panel" style={{ marginTop: 12, marginBottom: 12 }}>
      <span className="eyebrow">Assignment preview</span>
      <dl>
        <dt>Mbps package</dt><dd>{selectedPackage ? `${selectedPackage.downloadMbps || Math.round(selectedPackage.downloadKbps / 1024)} Mbps · Rs ${selectedPackage.pricePkr}/mo` : 'Not selected'}</dd>
        <dt>Manager</dt><dd>{selectedManager ? `${selectedManager.name}${selectedManager.username ? ' (@' + selectedManager.username + ')' : ''}` : (needsManager ? 'Not selected' : 'Dealer portal create')}</dd>
        <dt>City</dt><dd>{form.city || '—'}</dd>
        {!needsManager && <><dt>Dealer</dt><dd>{dealers.find((d) => String(d.id) === String(form.dealerId))?.businessName || '—'}</dd></>}
        <dt>Branch / area</dt><dd>{selectedManager?.branchName || form.branchId || '—'} · {selectedArea?.name || '—'}</dd>
      </dl>
    </section>

    {needsManager && !managers.length && <p className="form-error" role="status">No active WANCOM branch manager is available. Create or enable a manager and assign their WANCOM branch and location.</p>}
    {needsManager && selectedManager && !areas.length && <p className="form-error" role="status">This manager’s branch has no active coverage areas. Add coverage under Locations first. Existing managers do not create coverage areas automatically.</p>}
    {error && <div className="form-error" role="alert">{error}</div>}
    <button className="primary wide" type="submit" disabled={saving || (needsManager && (!selectedManager || !areas.length))}>{saving ? 'Saving…' : needsManager ? 'Submit application' : 'Create customer'}</button>
  </form></div>;
}
