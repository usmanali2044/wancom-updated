import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useAuthStore } from '../stores/authStore.js';
import { LoadingState, ErrorState } from '../components/LoadingState.jsx';
const base = '/technician-jobs';
const get = async (path) => (await api.get(base + path)).data;
const failure = (e) => e?.response?.data?.errors?.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') || e?.response?.data?.message || e.message || 'Could not save. Try again.';
const date = (v) => v ? new Date(v).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' }) : '—';
export function ImageUpload({ onChange, onBusyChange, multiple = false, label = 'Attach images (up to 3, 350KB each)' }) {
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  return <div><label>{label}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={reading} multiple={multiple} onChange={async (e) => {
    setError(''); const input = e.target; const files = Array.from(input.files || []);
    if (files.length > (multiple ? 3 : 1) || files.some((f) => f.size > 350000 || !['image/jpeg', 'image/png', 'image/webp'].includes(f.type))) { setError('Choose JPG, PNG or WebP images under 350KB each.'); input.value = ''; onChange([]); return; }
    setReading(true); onBusyChange?.(true);
    try {
      const rows = await Promise.all(files.map((file) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve({ name: file.name, url: reader.result }); reader.onerror = () => reject(new Error('Could not read the image')); reader.readAsDataURL(file); })));
      onChange(rows);
    } catch { setError('The image could not be read. Select it again.'); input.value = ''; onChange([]); }
    finally { setReading(false); onBusyChange?.(false); }
  }}/></label>{reading && <p role="status">Preparing image…</p>}{error && <p className="form-error" role="alert">{error}</p>}</div>;
}
export function Attachments({ rows }) {
  return rows?.length ? <div className="field-attachments">{rows.map((r, i) => <a href={r.url} key={i} target="_blank" rel="noreferrer">{r.url.startsWith('data:image/') ? <img src={r.url} alt={r.name}/> : r.name}</a>)}</div> : null;
}
export function TechnicianRecord({ person, onSaved }) {
  const current = useAuthStore((s) => s.staff); const [open, setOpen] = useState(false); const [reason, setReason] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
  const record = useQuery({ queryKey: ['technician-record', person.id], queryFn: () => get('/profiles/' + person.id), enabled: open });
  const action = useMutation({ mutationFn: async (kind) => (await api.post(base + '/profiles/' + person.id + '/' + kind, kind === 'terminate' ? { reason, effectiveDate } : {})).data, onSuccess: () => { void record.refetch(); onSaved(); } });
  return <details className="technician-record" onToggle={(e) => setOpen(e.currentTarget.open)}><summary>Full employment record · {person.cnicMasked || 'CNIC not recorded'}</summary>
    <div className="technician-record-body">
    {record.data?.photo && <figure className="technician-record-photo"><img className="field-photo" src={record.data.photo} alt={person.staff.name}/><figcaption>Employee photo</figcaption></figure>}
    {record.isPending ? <LoadingState/> : record.isError ? <ErrorState error={record.error}/> : <dl className="technician-record-fields">{[['Employee ID', record.data.staff.employeeCode], ['Username', record.data.staff.username], ['Email', record.data.staff.email], ['Phone', record.data.staff.phone], ['CNIC', record.data.cnic], ['Address', record.data.address], ['Emergency contact', record.data.emergencyContact], ['Joined', record.data.joinedAt?.slice(0, 10)], ['Employment', record.data.employmentStatus], ['Termination effective date', record.data.terminationEffectiveDate?.slice(0, 10)], ['Termination reason', record.data.terminationReason]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}</dl>}
    <div className="technician-record-actions">
    {['super_admin', 'admin'].includes(current.role) && person.staff.status === 'active' && (person.staff.mustChangePassword
      ? <button type="button" className="ghost" disabled={action.isPending} onClick={() => action.mutate('email-access')}>Resend initial access email</button>
      : <p className="muted">The technician has completed password setup. They can reset their password themselves using Forgot password on the staff sign-in page.</p>)}
    </div>
    {current.role === 'manager' && person.managerId === current.id && person.employmentStatus === 'active' && <form className="field-profile technician-record-termination" onSubmit={(e) => { e.preventDefault(); action.mutate('terminate'); }}><label>Effective date<input type="date" value={effectiveDate} required onChange={(e) => setEffectiveDate(e.target.value)}/></label><label>Termination reason<textarea required minLength={10} maxLength={1500} value={reason} onChange={(e) => setReason(e.target.value)}/></label><button className="ghost" disabled={action.isPending || reason.trim().length < 10}>Terminate employment and revoke access</button></form>}
    {action.isError && <p role="alert">{failure(action.error)}</p>}{action.isSuccess && <p role="status">{action.data.welcomeEmail ? (action.data.welcomeEmail.status === 'sent' ? (action.data.kind === 'password_reset' ? 'Username and password reset link emailed.' : 'Username and new temporary password emailed.') : 'Record retained. Email was not sent; check email settings and retry.') : 'Employment decision saved. Access ends on the effective date; history is retained.'}</p>}
    </div>
  </details>;
}
export function LeavePanel() {
  const current = useAuthStore((s) => s.staff); const cache = useQueryClient(); const [form, setForm] = useState({ startDate: '', endDate: '', reason: '' }); const [responses, setResponses] = useState({});
  const rows = useQuery({ queryKey: ['technician-leaves'], queryFn: () => get('/leaves'), refetchInterval: 15000 });
  const save = useMutation({ mutationFn: ({ path, data }) => api.post(base + path, data), onSuccess: () => { void cache.invalidateQueries({ queryKey: ['technician-leaves'] }); void cache.invalidateQueries({ queryKey: ['technician-jobs'] }); } });
  return <div className="field-profile">{current.role === 'technician' && <form className="panel field-profile" onSubmit={(e) => { e.preventDefault(); save.mutate({ path: '/leaves', data: form }); }}><h2>Request leave</h2><div className="form-grid">{['startDate', 'endDate'].map((key) => <label key={key}>{key === 'startDate' ? 'From' : 'Through'}<input type="date" required value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })}/></label>)}</div><label>Detailed reason for your manager<textarea required minLength={10} maxLength={2000} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}/></label><button className="primary" disabled={save.isPending}>Send leave request</button></form>}
    {save.isError && <p role="alert">{failure(save.error)}</p>}{rows.isPending ? <LoadingState/> : rows.isError ? <ErrorState error={rows.error}/> : !rows.data.length ? <p className="panel">No leave requests.</p> : rows.data.map((r) => <article className="panel field-profile" key={r.id}><h2>{r.technician.staff.name} · {r.status}</h2><p>{r.startDate.slice(0, 10)} — {r.endDate.slice(0, 10)}</p><p>{r.reason}</p>{r.response && <p>Manager: {r.response}</p>}{r.status === 'pending' && current.role === 'manager' && r.technician.managerId === current.id && <><label>Reply<textarea value={responses[r.id] || ''} onChange={(e) => setResponses({ ...responses, [r.id]: e.target.value })}/></label><div className="field-actions">{['approved', 'rejected'].map((status) => <button className="ghost" key={status} disabled={save.isPending} onClick={() => save.mutate({ path: '/leaves/' + r.id + '/review', data: { status, response: responses[r.id] || '' } })}>{status === 'approved' ? 'Approve leave' : 'Reject leave'}</button>)}</div></>}</article>)}
  </div>;
}
export function ManagerChat({ people, jobs, own }) {
  const current = useAuthStore((s) => s.staff); const [selected, setSelected] = useState(''); const [text, setText] = useState(''); const [jobId, setJobId] = useState(''); const [files, setFiles] = useState([]);
  const eligible = own ? [own] : people.filter((p) => p.managerId === current.id); const technicianId = own?.id || Number(selected);
  const messages = useQuery({ queryKey: ['technician-messages', technicianId], queryFn: () => get('/profiles/' + technicianId + '/messages'), enabled: Boolean(technicianId), refetchInterval: 5000 });
  const send = useMutation({ mutationFn: () => api.post(base + '/profiles/' + technicianId + '/messages', { text, jobId: jobId ? Number(jobId) : undefined, attachments: files }), onSuccess: () => { setText(''); setFiles([]); void messages.refetch(); } });
  return <div className="panel field-profile"><h2>{own ? 'Message your manager' : 'Technician messages'}</h2>{!own && <label>Technician<select value={selected} onChange={(e) => { setSelected(e.target.value); setJobId(''); }}><option value="">Choose your technician</option>{eligible.map((p) => <option key={p.id} value={p.id}>{p.staff.name}</option>)}</select></label>}
    {technicianId ? <>{messages.isPending ? <LoadingState/> : messages.isError ? <ErrorState error={messages.error}/> : <div className="field-chat" role="log" aria-label="Manager technician messages">{messages.data.length ? messages.data.map((m) => <article key={m.id} className={m.senderId === current.id ? 'field-chat-own' : ''}><strong>{m.senderId === current.id ? 'You' : own ? 'Manager' : 'Technician'}</strong><p>{m.text}</p>{m.jobId && <small>Job #{m.jobId}</small>}<Attachments rows={m.attachments}/><small>{date(m.createdAt)} · {m.readAt ? 'Read' : 'Sent'}</small></article>) : <p>No messages yet.</p>}</div>}
    <form className="field-profile" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}><label>Link a job (optional)<select value={jobId} onChange={(e) => setJobId(e.target.value)}><option value="">General message</option>{jobs.filter((j) => j.technicianId === technicianId).map((j) => <option key={j.id} value={j.id}>{j.jobNumber}</option>)}</select></label><label>Message<textarea required maxLength={2000} value={text} onChange={(e) => setText(e.target.value)}/></label><ImageUpload multiple onChange={setFiles}/><button className="primary" disabled={send.isPending || !text.trim()}>Send message</button>{send.isError && <p role="alert">{failure(send.error)}</p>}</form></> : <p>Choose a technician to open your private conversation.</p>}
  </div>;
}
export function PerformancePanel() {
  const [period, setPeriod] = useState('week'); const rows = useQuery({ queryKey: ['technician-reports', period], queryFn: () => get('/reports?period=' + period) });
  return <div className="panel field-profile"><label>Reporting period<select value={period} onChange={(e) => setPeriod(e.target.value)}><option value="week">Last 7 days</option><option value="month">Last 30 days</option></select></label><p className="muted">Review job type, blockers and feedback alongside completion totals. Assigned counts reflect current ownership.</p>{rows.isPending ? <LoadingState/> : rows.isError ? <ErrorState error={rows.error}/> : <><div className="field-stats">{Object.entries(rows.data.totals).map(([k, v]) => <div key={k}><span>{({ assigned: 'Assigned', completed: 'Completed', installations: 'Installations', repairs: 'Repairs / maintenance', pending: 'Pending', blocked: 'Blocked', overdue: 'Overdue', reopened: 'Reopened', firstVisitResolved: 'Resolved on first visit', avgWorkHours: 'Average work hours', avgRating: 'Customer rating' })[k] || k}</span><strong>{v == null ? '—' : Number(v).toFixed(Number.isInteger(v) ? 0 : 1)}</strong></div>)}</div><div className="field-table"><table><thead><tr><th>Technician</th><th>Assigned</th><th>Completed</th><th>Installations</th><th>Repairs</th><th>Pending</th><th>Overdue</th></tr></thead><tbody>{rows.data.people.map((p) => <tr key={p.id}><th>{p.name}</th>{['assigned', 'completed', 'installations', 'repairs', 'pending', 'overdue'].map((k) => <td key={k}>{p[k]}</td>)}</tr>)}</tbody></table></div><h2>Activity log</h2>{rows.data.events.length ? rows.data.events.map((e) => <p key={e.id}><strong>{e.jobNumber} · {e.action.replaceAll('_', ' ')}</strong><br/>{date(e.createdAt)} · Actor {e.actorId || 'Automatic'}{e.detail?.reason ? ' · ' + e.detail.reason : e.detail?.note ? ' · ' + e.detail.note : ''}</p>) : <p>No recent activities.</p>}</>}
  </div>;
}
export function BranchCalendar({ branches, onSaved }) {
  const [selected, setSelected] = useState(''); const branch = branches.find((b) => b.id === Number(selected));
  return <div className="panel field-profile"><h2>Assignment calendar</h2><p>Assignments can happen at any time of day. Branch working days and holidays still apply, using Pakistan time.</p><label>Branch<select value={selected} onChange={(e) => setSelected(e.target.value)}><option value="">Choose branch</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>{branch && <CalendarForm key={branch.id} branch={branch} onSaved={onSaved}/>}</div>;
}
function CalendarForm({ branch, onSaved }) {
  const [days, setDays] = useState(branch.workingDays || [1, 2, 3, 4, 5, 6]); const [holidays, setHolidays] = useState((branch.holidays || []).join('\n'));
  const save = useMutation({ mutationFn: () => api.patch(base + '/branches/' + branch.id + '/calendar', { workingDays: days, holidays: holidays.split(/\s+/).filter(Boolean) }), onSuccess: onSaved });
  return <form className="field-profile" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}><div className="field-checks">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => <label key={d}><input type="checkbox" checked={days.includes(i)} onChange={(e) => setDays(e.target.checked ? [...days, i] : days.filter((x) => x !== i))}/>{d}</label>)}</div><label>Holidays (YYYY-MM-DD, one per line)<textarea value={holidays} onChange={(e) => setHolidays(e.target.value)}/></label><button className="ghost" disabled={save.isPending}>Save calendar</button>{save.isError && <p role="alert">{failure(save.error)}</p>}{save.isSuccess && <p role="status">Calendar saved.</p>}</form>;
}
