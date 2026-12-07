import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, Mail } from 'lucide-react';
import { api } from '../lib/api.js';
import { CnicInput } from '../components/CnicInput.jsx';
import { PhoneInput } from '../components/PhoneInput.jsx';
import { ImageUpload } from './WorkforcePanels.jsx';
const base = '/technician-jobs';
const emptyForm = () => ({ name: '', email: '', phone: '', cnic: '', address: '', emergencyContact: '', joinedAt: '', branchId: '', managerId: '', skills: ['repair'], assignedAreaIds: [] });
const failure = (e) => e?.response?.data?.errors?.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') || e?.response?.data?.message || 'Could not save. Please try again.';
function DeliveryNotice({ result }) {
  if (!result) return null;
  const sent = result.welcomeEmail?.status === 'sent';
  return <p role={sent ? 'status' : 'alert'} className={sent ? 'technician-email-sent' : 'form-error'}>{sent
    ? result.kind === 'password_reset' ? 'Username and password reset link sent to the technician’s email.' : 'Username, temporary password and portal link sent to the technician’s email.'
    : 'The record is saved, but email delivery was unsuccessful. Check the email settings and retry Send access email.'}</p>;
}
export function TechnicianAccessPanel({ people, initialId, onViewRecord }) {
  const [selection, setSelection] = useState(initialId ? String(initialId) : '');
  const person = people.find((p) => String(p.id) === selection);
  const active = person?.employmentStatus === 'active' && person?.staff.status === 'active';
  const pending = useRef(false);
  const send = useMutation({ mutationFn: async () => (await api.post(`${base}/profiles/${person.id}/email-access`, {})).data });
  return <section className="panel field-profile"><h2>Email technician access</h2>
    <label>Select technician<select value={selection} disabled={send.isPending} onChange={(e) => { setSelection(e.target.value); send.reset(); }}><option value="">Choose a technician</option>{people.map((p) => <option key={p.id} value={p.id}>{p.staff.name} · {p.staff.employeeCode || p.staff.username}{p.employmentStatus !== 'active' ? ' · ' + p.employmentStatus : ''}</option>)}</select></label>
    {!people.length && <p className="muted">Register a technician first. Their saved record will appear here.</p>}
    {person && <><dl><dt>Employee ID</dt><dd>{person.staff.employeeCode || '—'}</dd><dt>Username</dt><dd>{person.staff.username}</dd><dt>Send to</dt><dd>{person.staff.email}</dd></dl>
      <p className="muted">{person.staff.mustChangePassword ? 'Registration already sends access automatically. Use this button to resend the username, portal link and a new temporary password if needed. This replaces the previous temporary password.' : 'Initial password setup is complete. The technician can use Forgot password on the staff sign-in page to reset their password themselves.'}</p>
      {!active && <p className="form-error">This technician’s account is inactive. Access emails are available only for active accounts.</p>}
      <div className="field-actions">{person.staff.mustChangePassword && <button className="primary" type="button" disabled={!active || send.isPending} onClick={async () => { if (pending.current) return; pending.current = true; try { await send.mutateAsync(); } catch { /* Shown below. */ } finally { pending.current = false; } }}><Mail size={17} aria-hidden="true"/>{send.isPending ? 'Sending email…' : 'Resend initial access email'}</button>}
      {onViewRecord && <button className="ghost" type="button" onClick={() => onViewRecord(person.id)}>View record</button>}</div></>}
    {send.isError && <p className="form-error" role="alert">{failure(send.error)}</p>}
    {send.isSuccess && <DeliveryNotice result={send.data}/>}
  </section>;
}
function RegisteredDialog({ created, onClose, onViewRecord }) {
  return <div className="modal-backdrop"><section className="modal field-profile technician-registered-dialog" role="dialog" aria-modal="true" aria-labelledby="technician-registered-title" onKeyDown={(e) => {
    if (e.key === 'Escape') onClose();
    if (e.key === 'Tab') {
      const buttons = [...e.currentTarget.querySelectorAll('button:not(:disabled)')];
      const first = buttons[0]; const last = buttons[buttons.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }}>
    <CheckCircle2 className="technician-success-icon" size={52} aria-hidden="true"/>
    <h2 id="technician-registered-title">Technician registered</h2>
    <p><strong>{created.name}</strong>’s account and employment record have been saved.</p>
    <dl><dt>Employee ID</dt><dd>{created.employeeCode}</dd><dt>Username</dt><dd>{created.username}</dd><dt>Email</dt><dd>{created.email}</dd></dl>
    <DeliveryNotice result={created}/>
    <div className="field-actions"><button className="primary" type="button" autoFocus onClick={() => onViewRecord(created.technicianId)}>View record</button><button className="ghost" type="button" onClick={onClose}>Close</button></div>
  </section></div>;
}
export function RegisterTechnician({ branches, managers, areas, branchManager, onBusyChange, onSaved, onViewRecord }) {
  const ownBranch = branchManager && branches.find((branch) => branchManager.allowedBranchIds?.includes(branch.id));
  const initialForm = () => ({ ...emptyForm(), branchId: ownBranch?.id || '', managerId: ownBranch ? branchManager.id : '' });
  const [form, setForm] = useState(initialForm);
  const coverage = areas.filter((area) => area.branchId === Number(form.branchId));
  const [photo, setPhoto] = useState([]); const [photoBusy, setPhotoBusy] = useState(false); const [uploadKey, setUploadKey] = useState(0);
  const [created, setCreated] = useState(null); const [showSuccess, setShowSuccess] = useState(false);
  const submitting = useRef(false);
  const change = (key, value) => setForm((s) => ({ ...s, [key]: value }));
  const save = useMutation({ mutationFn: async () => (await api.post(base + '/profiles', { ...form, branchId: Number(form.branchId), managerId: Number(form.managerId), photo: photo[0]?.url })).data,
    onSuccess: (result) => { setCreated(result); setShowSuccess(true); void onSaved?.(result); } });
  const viewRecord = (id) => { setShowSuccess(false); onViewRecord?.(id); };
  if (created) return <>
    <section className="panel field-profile"><CheckCircle2 size={32} className="technician-success-icon" aria-hidden="true"/><h2>Technician record saved</h2><p>{created.name} · {created.employeeCode} · @{created.username}</p><DeliveryNotice result={created}/>
      <div className="field-actions"><button className="primary" type="button" onClick={() => viewRecord(created.technicianId)}>View record</button><button className="ghost" type="button" onClick={() => { setCreated(null); setForm(initialForm()); setPhoto([]); setUploadKey((n) => n + 1); save.reset(); }}>Register another technician</button></div>
    </section>
    {showSuccess && <RegisteredDialog created={created} onClose={() => setShowSuccess(false)} onViewRecord={viewRecord}/>}
  </>;
  return <form className="field-profile" onSubmit={async (event) => {
    event.preventDefault();
    if (submitting.current || photoBusy) return;
    submitting.current = true;
    onBusyChange(true);
    try {
      await save.mutateAsync();
    } catch {
      // The mutation error is shown below the form.
    } finally {
      submitting.current = false;
      onBusyChange(false);
    }
  }}>
    <p className="muted">The technician’s generated username, temporary password and portal link will be emailed when their record is saved.</p>
    {branchManager && !ownBranch && <p role="alert" className="form-error">Your account needs an active WANCOM branch before you can register a technician.</p>}
    <fieldset className="technician-registration-fields" disabled={save.isPending}>
      <div className="form-grid">
        <label>Full name<input required minLength={2} maxLength={120} value={form.name} onChange={(e) => change('name', e.target.value)}/></label>
        <label>Email<input type="email" required maxLength={160} value={form.email} onChange={(e) => change('email', e.target.value)}/></label>
        <label>Phone<PhoneInput mobile required value={form.phone} onChange={(e) => change('phone', e.target.value)}/></label>
        <label>CNIC<CnicInput required value={form.cnic} onChange={(cnic) => change('cnic', cnic)}/><small className="muted">13 digits; hyphens are added automatically.</small></label>
        <label>Home address<input required minLength={8} maxLength={1000} value={form.address} onChange={(e) => change('address', e.target.value)}/></label>
        <label>Emergency contact<input required minLength={5} maxLength={200} value={form.emergencyContact} onChange={(e) => change('emergencyContact', e.target.value)}/></label>
        <label>Joining date<input type="date" required value={form.joinedAt} onChange={(e) => change('joinedAt', e.target.value)}/></label>
        {branchManager ? <>
          <label>Branch<input readOnly value={ownBranch ? ownBranch.name + ' · ' + ownBranch.city : ''}/></label>
          <label>Reporting manager<input readOnly value={branchManager.name}/></label>
        </> : <>
        <label>Branch<select required value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value, managerId: '', assignedAreaIds: [] })}><option value="">Choose branch</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name} · {b.city}</option>)}</select></label>
        <label>Reporting manager<select required value={form.managerId} onChange={(e) => change('managerId', e.target.value)}><option value="">Choose manager</option>{managers.filter((m) => m.allowedBranchIds?.includes(Number(form.branchId))).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        </>}
      </div>
      <fieldset><legend>Skills</legend><div className="field-checks">{['installation', 'repair'].map((s) => <label key={s}><input type="checkbox" checked={form.skills.includes(s)} onChange={(e) => change('skills', e.target.checked ? [...form.skills, s] : form.skills.filter((x) => x !== s))}/>{s === 'repair' ? 'Repair / maintenance' : 'Installation'}</label>)}</div></fieldset>
      <fieldset><legend>Coverage sectors</legend><div className="field-checks">{coverage.map((a) => <label key={a.id}><input type="checkbox" checked={form.assignedAreaIds.includes(a.id)} onChange={(e) => change('assignedAreaIds', e.target.checked ? [...form.assignedAreaIds, a.id] : form.assignedAreaIds.filter((x) => x !== a.id))}/>{a.name}</label>)}{!coverage.length && <p className="muted">{form.branchId ? 'No active coverage sectors in this branch.' : 'Select a branch to see coverage sectors.'}</p>}</div></fieldset>
      <ImageUpload key={uploadKey} onChange={setPhoto} onBusyChange={setPhotoBusy} label="Technician photo (JPG, PNG or WebP, up to 350KB)"/>
      {photo[0] && <div className="technician-photo-preview"><img className="field-photo" src={photo[0].url} alt="Selected technician photo"/><div><p role="status"><CheckCircle2 size={18} aria-hidden="true"/> Photo selected: {photo[0].name}</p><small className="muted">Ready to save with this technician’s record.</small><button className="ghost" type="button" onClick={() => { setPhoto([]); setUploadKey((n) => n + 1); }}>Remove photo</button></div></div>}
    </fieldset>
    {save.isError && <p className="form-error" role="alert">{failure(save.error)}</p>}
    <button className="primary" type="submit" disabled={save.isPending || photoBusy || !form.managerId || !form.skills.length || !form.assignedAreaIds.length}>{save.isPending ? 'Saving record and sending email…' : photoBusy ? 'Preparing photo…' : 'Register and email access'}</button>
  </form>;
}
