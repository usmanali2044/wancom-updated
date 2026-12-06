import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuthStore } from '../stores/authStore.js';
import { PageHeader } from '../components/PageHeader.jsx';
import './field-service.css';

const localTime = (value) => value ? new Date(Date.parse(value) + 18_000_000).toISOString().slice(0, 16) : '';
const displayTime = (value) => value ? localTime(value).replace('T', ' ') + ' PKT' : '';
const status = { submitted: 'Submitted', accepted: 'Inspection pending', inspected: 'Ready to schedule',
  scheduled: 'Installation scheduled', completed: 'Completed', rejected: 'Rejected' };

function Scope({ branches, manager }) {
  const [branchId, setBranchId] = useState('');
  const branch = manager ? branches[0] : branches.find((row) => row.id === Number(branchId));
  return <div className="field-grid">
    {manager ? <p><strong>Branch</strong> {branch?.name || 'Unavailable'}<input type="hidden" name="branchId" value={branch?.id ?? ''}/></p> :
    <label>Branch<select required name="branchId" value={branchId} onChange={(event) => setBranchId(event.target.value)}>
      <option value="">Select branch</option>
      {branches.map((row) => <option key={row.id} value={row.id}>{row.name} · {row.city}</option>)}
    </select></label>}
    <label>Area<select key={branch?.id} name="areaId" required={manager} disabled={!branch}>
      <option value="">{manager ? 'Select an area' : 'Entire branch'}</option>
      {branch?.areas.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
    </select></label>
  </div>;
}

const readScope = (form) => ({ branchId: Number(form.get('branchId')), areaId: Number(form.get('areaId')) || null });
const readContent = (form) => Object.fromEntries(['title', 'message', 'startsAt', 'estimatedRestoreAt'].map((name) => [name, form.get(name)]));
function NoticeInputs({ row }) {
  return <>
    <label>Title<input required name="title" minLength={3} maxLength={100} defaultValue={row?.title}/></label>
    <label>Customer message<textarea required name="message" minLength={3} maxLength={500} defaultValue={row?.message}/></label>
    <div className="field-grid">
      <label>Starts (PKT)<input required type="datetime-local" name="startsAt" defaultValue={localTime(row?.startsAt)}/></label>
      <label>Estimated restoration (PKT)<input type="datetime-local" name="estimatedRestoreAt" defaultValue={localTime(row?.estimatedRestoreAt)}/></label>
    </div>
  </>;
}

export function FieldServicePage({ notices = false }) {
  const manager = useAuthStore((state) => state.staff?.role === 'manager');
  const resource = notices ? 'notices' : 'shifts';
  const base = '/field-service/';
  const [rows, setRows] = useState(null);
  const [branches, setBranches] = useState([]);
  const [error, setError] = useState('');
  const [listError, setListError] = useState(false);
  const [locationError, setLocationError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [selected, setSelected] = useState(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const options = { signal: controller.signal, timeout: 10000 };
    const loadRows = () => api.get(base + resource, options).then(({ data }) => {
      if (active) {
        setRows(data);
        setListError(false);
      }
    }).catch(() => {
      if (active) setListError(true);
    });
    void loadRows();
    const timer = notices ? undefined : window.setInterval(loadRows, 15000);
    api.get(base + 'locations', options).then(({ data }) => {
      if (active) {
        setBranches(data);
        setLocationError(false);
      }
    }).catch(() => {
      if (active) {
        setBranches([]);
        setLocationError(true);
      }
    });
    return () => { active = false; controller.abort(); window.clearInterval(timer); };
  }, [notices, resource, version]);

  async function save(id, data) {
    setBusy(true);
    setError('');
    try {
      const result = id ? await api.patch(base + resource + '/' + id, data) : await api.post(base + resource, data);
      setRows((items) => id ? items.map((row) => row.id === id ? { ...row, ...result.data } : row) : [result.data, ...(items || [])]);
      setEditing(null);
      setVersion((value) => value + 1);
      return true;
    } catch (failure) {
      setError(failure.response?.data?.message || 'Could not save the change');
      return false;
    } finally { setBusy(false); }
  }
  function schedule(event, row) {
    event.preventDefault();
    void save(row.id, { action: 'schedule', slot: new FormData(event.currentTarget).get('slot') });
  }
  const branchName = (id) => branches.find((branch) => branch.id === id)?.name || 'Branch #' + id;
  const scopeName = (row) => {
    const branch = branches.find((entry) => entry.id === row.branchId);
    return [branch?.name || 'Branch #' + row.branchId,
      row.areaId ? branch?.areas.find((entry) => entry.id === row.areaId)?.name || 'Area #' + row.areaId : 'Entire branch'].join(' · ');
  };

  return <div className="field-service">
    <PageHeader title={notices ? 'Area Service Status' : 'Connection Shift Requests'}
      description={notices ? (manager ? 'Publish maintenance and outage updates for areas in your branch.' : 'Publish maintenance and outage updates for the affected customers.')
        : manager ? 'Review shifts assigned to your branch, record inspections and schedule installation.'
          : 'Assign incoming shift requests to the branch that will handle the move.'}/>
    <button type="button" onClick={() => { setError(''); setVersion((value) => value + 1); }}>Refresh</button>
    {error && <p role="alert" className="state-card error">{error}</p>}
    {listError && <p role="alert" className="state-card error">Could not load records. Select Refresh to try again.</p>}
    {locationError && <p role="alert" className="state-card error">Branch and area options are unavailable. Select Refresh to retry.</p>}
    {notices && <form className="field-panel" onSubmit={async (event) => {
      event.preventDefault();
      const target = event.currentTarget;
      const form = new FormData(target);
      if (await save(null, { ...readScope(form), ...readContent(form), kind: form.get('kind') })) target.reset();
    }}>
      <h2>Publish service notice</h2>
      <Scope branches={branches} manager={manager} key={rows?.[0]?.id ?? 0}/>
      <label>Type<select name="kind"><option value="maintenance">Maintenance</option><option value="outage">Outage</option></select></label>
      <NoticeInputs/>
      <button className="primary" disabled={busy || !branches.length || (manager && !branches[0]?.areas.length)}>Publish notice</button>
    </form>}
    {!rows && !listError && <p>Loading records…</p>}
    {rows?.length === 0 && <p>{notices ? 'No service notices yet.' : manager ? 'No shift requests assigned to your branch yet.' : 'No connection shift requests yet.'}</p>}
    {rows?.map((row) => notices
      ? <article key={row.id} className="field-panel">
        <h2>{row.title}</h2><p>{scopeName(row)} · {row.kind}{row.resolvedAt ? ' · Resolved' : ''}</p>
        <p>{row.message}</p><p>Starts {displayTime(row.startsAt)}{row.estimatedRestoreAt ? ' · Estimated restoration ' + displayTime(row.estimatedRestoreAt) : ''}</p>
        <small>Updated {displayTime(row.updatedAt)}</small>
        {!row.resolvedAt && (!manager || row.areaId !== null) && <div className="field-actions">
          <button type="button" onClick={() => setEditing(editing === row.id ? null : row.id)}>Edit notice</button>
          <button type="button" disabled={busy} onClick={() => save(row.id, { resolve: true })}>Mark resolved</button>
        </div>}
        {editing === row.id && <form onSubmit={(event) => {
          event.preventDefault();
          void save(row.id, readContent(new FormData(event.currentTarget)));
        }}><NoticeInputs row={row}/><button className="primary" disabled={busy}>Save changes</button></form>}
      </article>
      : <article key={row.id} className="field-panel">
        <h2>Shift #{row.id} · {row.customer?.fullName}</h2>
        <p>{status[row.state]} · {row.destinationBranchId ? branchName(row.destinationBranchId) : 'Awaiting branch assignment'}</p>
        <p><strong>New address</strong> {row.address}</p>
        <button type="button" onClick={() => setSelected(selected === row.id ? null : row.id)}>{selected === row.id ? 'Close details' : 'Review request'}</button>
        {!manager && row.state === 'submitted' && <form key={row.destinationBranchId} onSubmit={(event) => {
          event.preventDefault();
          const branchId = Number(new FormData(event.currentTarget).get('branchId'));
          void save(row.id, { action: 'assign', branchId });
        }}>
          <label>Assign to branch<select required name="branchId" defaultValue={row.destinationBranchId ?? ''}>
            <option value="">Select destination branch</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name} · {branch.city}</option>)}
          </select></label>
          <button className="primary" disabled={busy || !branches.length}>{row.destinationBranchId ? 'Change assigned branch' : 'Assign to branch'}</button>
        </form>}
        {row.state === 'scheduled' && row.slotAt && <>
          <p><strong>Confirmed appointment</strong> {displayTime(row.slotAt)} · Email {row.emailStatus || 'pending'}</p>
          {manager && <button type="button" className="primary" disabled={busy}
            onClick={() => save(row.id, { action: 'complete' })}>Mark installation complete</button>}
        </>}
        {row.state === 'completed' && row.completedAt && <small>Connection shifted {displayTime(row.completedAt)}</small>}
        {selected === row.id && <div className="field-detail">
          <p><strong>Current address</strong> {row.customer?.address || 'Unavailable'}</p>
          <p><strong>Reason</strong> {row.reason}</p>
          {row.decisionNote && <p>{row.decisionNote}</p>}
          {manager && row.state === 'submitted' && <form onSubmit={(event) => {
            event.preventDefault();
            const areaId = Number(new FormData(event.currentTarget).get('areaId'));
            void save(row.id, { action: 'accept', branchId: row.destinationBranchId, areaId });
          }}>
            <label>Destination service area<select required name="areaId" defaultValue="">
              <option value="">Select service area</option>
              {branches.find((branch) => branch.id === row.destinationBranchId)?.areas.map((area) =>
                <option key={area.id} value={area.id}>{area.name}</option>)}
            </select></label>
            <button className="primary" disabled={busy || !branches.find((branch) => branch.id === row.destinationBranchId)?.areas.length}>Accept application</button>
          </form>}
          {manager && ['submitted', 'accepted', 'inspected'].includes(row.state) && <form onSubmit={(event) => {
            event.preventDefault();
            void save(row.id, { action: 'reject', note: new FormData(event.currentTarget).get('note') });
          }}><label>Rejection reason<input name="note" required minLength={3} maxLength={255}/></label>
            <button disabled={busy}>Reject request</button></form>}
          {manager && row.state === 'accepted' && <button className="primary" disabled={busy} onClick={() => save(row.id, { action: 'inspect' })}>Mark inspection complete</button>}
          {manager && ['inspected', 'scheduled'].includes(row.state) && <form key={row.slotAt} onSubmit={(event) => schedule(event, row)}>
            <label>Installation slot (PKT, 9 AM–5 PM)<input name="slot" required type="datetime-local" step="1800" defaultValue={localTime(row.slotAt)}/></label>
            <button className="primary" disabled={busy}>{row.slotAt ? 'Change appointment' : 'Schedule installation'}</button>
          </form>}
          {row.requestedSlotAt && <div className="field-actions">
            <p>Customer requested {displayTime(row.requestedSlotAt)}</p>
            {manager && <><button disabled={busy} onClick={() => save(row.id, { action: 'schedule', slot: localTime(row.requestedSlotAt) })}>Confirm requested time</button>
            <button disabled={busy} onClick={() => save(row.id, { action: 'keep' })}>Keep original time</button></>}
          </div>}
          {manager && row.state === 'scheduled' && ['failed', 'pending'].includes(row.emailStatus) &&
            <button type="button" disabled={busy} onClick={() => save(row.id, { action: 'retry-email' })}>Retry appointment email</button>}
        </div>}
      </article>)}
  </div>;
}
