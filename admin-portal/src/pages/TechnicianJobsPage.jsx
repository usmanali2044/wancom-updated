import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, ClipboardList, MessageSquare, Wrench } from 'lucide-react';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { useAuthStore } from '../stores/authStore.js';
import './field-workspace.css';
import { Attachments, ImageUpload, TechnicianRecord, LeavePanel, ManagerChat, PerformancePanel, BranchCalendar } from './WorkforcePanels.jsx';
import { RegisterTechnician, TechnicianAccessPanel } from './TechnicianRegistration.jsx';

const base = '/technician-jobs';
const jobTypes = ['installation', 'repair'];
const dayFormat = new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi' });
const pakistanDate = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: 'Asia/Karachi' });
const category = { network: 'Network issue', billing: 'Billing and pricing', general: 'General service query' };
const jobDate = (value) => value ? dayFormat.format(new Date(value)) : '—';
const sameDay = (value) => value && pakistanDate.format(new Date(value)) === pakistanDate.format(new Date());
const failure = (error) => error?.response?.data?.message || 'Could not save this change. Try again.';
const get = async (path, params) => (await api.get(base + path, { params })).data;

function JobCard({ job, fieldOnly, onUpdate, busy, people = [], onSaved }) {
  const current = useAuthStore((s) => s.staff);
  const canManageJob = current.role === 'manager';
  const canRecordWork = current.role === 'technician';
  const [cancelReason, setCancelReason] = useState('');
  const [note, setNote] = useState(''); const [equipment, setEquipment] = useState(''); const [evidence, setEvidence] = useState([]);
  const [selected, setSelected] = useState(''); const [reason, setReason] = useState('');
  const action = useMutation({ mutationFn: ({ path, data }) => api.post(base + '/' + job.id + path, data), onSuccess: onSaved });
  return <article className="panel field-job">
    <header><div><span className="field-reference">{job.jobNumber}</span><h2>{job.jobType === 'repair' ? 'Repair / maintenance' : job.jobType}</h2></div><StatusBadge value={job.status}/></header>
    <p>{job.description || 'Subscriber field visit'}</p><dl>
      {!fieldOnly && <><dt>Assigned to</dt><dd>{job.technician?.staff.name || 'Waiting for technician'}</dd></>}
      <dt>Customer</dt><dd>{job.customerName || '#' + job.customerId}</dd>
      {job.customerPhone && <><dt>Contact</dt><dd><a href={'tel:' + job.customerPhone}>{job.customerPhone}</a></dd></>}
      <dt>Assigned / visit time</dt><dd>{jobDate(job.scheduledAt)}</dd>
      <dt>Location</dt><dd>{[job.address, job.city].filter(Boolean).join(', ') || '—'}{job.latitude != null && <a href={'https://www.openstreetmap.org/?mlat=' + job.latitude + '&mlon=' + job.longitude + '#map=17/' + job.latitude + '/' + job.longitude} target="_blank" rel="noreferrer"> Open map pin</a>}</dd>
      {job.queueReason && <><dt>Waiting reason</dt><dd>{job.queueReason}</dd></>}
      {job.assignmentReason && <><dt>Assignment</dt><dd>{job.assignmentReason}</dd></>}
      {job.blocker && <><dt>Blocker</dt><dd>{job.blocker}</dd></>}
      {job.startedAt && <><dt>Started</dt><dd>{jobDate(job.startedAt)}</dd></>}
      {job.completedAt && <><dt>Submitted</dt><dd>{jobDate(job.completedAt)}</dd></>}
      {job.completionNote && <><dt>Completion notes</dt><dd>{job.completionNote}</dd></>}
      {job.equipment && <><dt>Equipment</dt><dd>{job.equipment}</dd></>}
    </dl><Attachments rows={job.evidence}/>
    {canRecordWork && job.status === 'in_progress' && <><label>Work notes / blocker<textarea value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)}/></label>{job.jobType === 'installation' && <label>Installed equipment<textarea value={equipment} maxLength={1500} onChange={(e) => setEquipment(e.target.value)}/></label>}<ImageUpload multiple onChange={setEvidence}/></>}
    <div className="field-actions">
      {canRecordWork && ['scheduled', 'blocked'].includes(job.status) && <button className="primary" disabled={busy} onClick={() => onUpdate(job.id, 'in_progress')}>{job.status === 'blocked' ? 'Resume job' : 'Start job'}</button>}
      {canRecordWork && job.status === 'in_progress' && <><button className="primary" disabled={busy || !note.trim()} onClick={() => onUpdate(job.id, 'completed', note, { ...(job.jobType === 'installation' ? { equipment } : {}), evidence })}>{job.connectionId ? 'Submit for manager approval' : 'Complete field work'}</button><button className="ghost" disabled={busy || !note.trim()} onClick={() => onUpdate(job.id, 'blocked', undefined, { blocker: note })}>Report blocker</button></>}
    </div>
    {canManageJob && ['queued', 'scheduled', 'in_progress', 'blocked'].includes(job.status) && <details><summary>Change assignment</summary><form className="field-profile" onSubmit={(e) => { e.preventDefault(); action.mutate({ path: '/reassign', data: { technicianId: Number(selected), reason } }); }}><label>Technician<select required value={selected} onChange={(e) => setSelected(e.target.value)}><option value="">Choose technician</option>{people.filter((p) => p.branchId === job.branchId && p.employmentStatus === 'active').map((p) => <option key={p.id} value={p.id}>{p.staff.name}</option>)}</select></label><label>Reason<textarea required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)}/></label><button className="ghost" disabled={action.isPending}>Recheck eligibility and assign</button></form></details>}
    {canManageJob && ['queued', 'scheduled', 'in_progress', 'blocked'].includes(job.status) && <details><summary>Cancel visit</summary><form className="field-profile" onSubmit={(e) => { e.preventDefault(); onUpdate(job.id, 'cancelled', undefined, { reason: cancelReason }); }}><label>Cancellation reason<textarea required minLength={5} maxLength={1500} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)}/></label><p className="muted">Cancelling this visit keeps the customer complaint open. Arrange another visit if it is still needed.</p><button className="ghost" disabled={busy || cancelReason.trim().length < 5}>Cancel visit</button></form></details>}
    {['awaiting_approval', 'approving'].includes(job.status) && <p role="status">Awaiting the owning branch manager’s installation review.</p>}
    {['awaiting_approval', 'approving'].includes(job.status) && current.role === 'manager' && <div className="field-profile"><label>Review notes<textarea required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)}/></label><div className="field-actions">{['approved', 'rejected'].map((decision) => <button className="ghost" key={decision} disabled={action.isPending || reason.trim().length < 5} onClick={() => action.mutate({ path: '/installation-review', data: { decision, reason } })}>{decision === 'approved' ? 'Approve installation' : 'Return for follow-up'}</button>)}</div></div>}
    {action.isError && <p role="alert">{failure(action.error)}</p>}
    {job.events?.length > 0 && <details><summary>Activity history</summary>{job.events.map((e) => <p key={e.id}>{jobDate(e.createdAt)} · {e.action.replaceAll('_', ' ')}{e.detail?.reason ? ' · ' + e.detail.reason : ''}</p>)}</details>}
  </article>;
}

function ProfileForm({ person, areas, branches, managers, onSaved }) {
  const [skills, setSkills] = useState(() => Array.isArray(person.skills) ? person.skills.filter((skill) => jobTypes.includes(skill)) : []);
  const [coverage, setCoverage] = useState(() => Array.isArray(person.assignedAreaIds) ? person.assignedAreaIds.filter((id) => areas.some((area) => area.id === id)) : []);
  const [branchId, setBranchId] = useState(person.branchId || '');
  const [managerId, setManagerId] = useState(person.managerId || '');
  const current = useAuthStore((s) => s.staff);
  const [available, setAvailable] = useState(person.isAvailable);
  const save = useMutation({ mutationFn: () => api.patch(base + '/profiles/' + person.id, {
    branchId: Number(branchId), managerId: Number(managerId), skills, assignedAreaIds: coverage, isAvailable: available,
  }), onSuccess: onSaved });
  return <article className="panel field-profile"><form className="field-profile" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
    <h2>{person.staff.name}</h2>
    <p className="muted">{person._count.jobs} jobs including unfinished visits · {person.onLeave ? 'On approved leave' : person.employmentStatus}</p>
    <label>Branch<select required disabled={current.role === 'manager'} value={branchId} onChange={(e) => { setBranchId(e.target.value); setManagerId(''); setCoverage([]); }}><option value="">Choose branch</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
    <label>Reporting manager<select required disabled={current.role === 'manager'} value={managerId} onChange={(e) => setManagerId(e.target.value)}><option value="">Choose manager</option>{managers.filter((m) => m.allowedBranchIds?.includes(Number(branchId))).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
    <fieldset><legend>Skills</legend><div className="field-checks">{jobTypes.map((skill) => <label key={skill}>
      <input type="checkbox" checked={skills.includes(skill)} onChange={(event) => setSkills(event.target.checked ? [...skills, skill] : skills.filter((it) => it !== skill))}/>{skill === 'repair' ? 'Repair / maintenance' : 'Installation'}
    </label>)}</div></fieldset>
    <fieldset><legend>Service areas</legend><div className="field-checks field-areas">{areas.filter((area) => area.branchId === Number(branchId)).map((area) => <label key={area.id}>
      <input type="checkbox" checked={coverage.includes(area.id)} onChange={(event) => setCoverage(event.target.checked ? [...coverage, area.id] : coverage.filter((it) => it !== area.id))}/>
      {area.name} · {area.city} · {area.branch?.name}
    </label>)}{areas.length === 0 && <p className="muted">No active service areas.</p>}</div></fieldset>
    <p className="muted">No daily task limit. Workload helps select the next technician.</p><div className="field-actions">
      <label className="field-toggle"><input type="checkbox" checked={available} onChange={(event) => setAvailable(event.target.checked)}/>Available for work</label></div>
    {save.isError && <p className="form-error" role="alert">{failure(save.error)}</p>}
    {save.isSuccess && <p role="status">Profile saved.</p>}
    <button className="primary" disabled={save.isPending || person.employmentStatus !== 'active'}>Save profile</button>
    </form><TechnicianRecord person={person} onSaved={onSaved}/>
  </article>;
}

function NewJob({ people, onSaved }) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [customer, setCustomer] = useState(null);
  const [skill, setSkill] = useState('installation');
  const [technician, setTechnician] = useState('');
  const [date, setDate] = useState('');
  const [notes, setNotes] = useState('');
  const customers = useQuery({ queryKey: ['field-customers', search], queryFn: () => get('/customers', { search }), enabled: Boolean(search) });
  const eligible = customer ? people.filter((person) => person.isAvailable && person.skills?.includes(skill) && person.assignedAreaIds?.includes(customer.areaId)) : [];
  const save = useMutation({ mutationFn: () => api.post(base, {
    customerId: customer.id, technicianId: technician ? Number(technician) : undefined, jobType: skill, description: notes,
    scheduledAt: date + ':00+05:00',
  }), onSuccess: onSaved });
  return <div className="panel field-profile">
    <h2>Assign a visit</h2>
    <form className="field-actions" onSubmit={(event) => { event.preventDefault(); setSearch(text.trim()); setCustomer(null); setTechnician(''); }}>
      <label>Find subscriber<input value={text} onChange={(event) => setText(event.target.value)} required maxLength={80}/></label>
      <button className="ghost" type="submit">Search subscribers</button>
    </form>
    {search && <div className="field-results">
      {customers.isPending && <p>Searching…</p>}
      {customers.isError && <p role="alert">{failure(customers.error)}</p>}
      {customers.data?.length === 0 && <p>No subscribers found.</p>}
      {customers.data?.map((person) => <button className="ghost" type="button" aria-pressed={customer?.id === person.id} key={person.id}
        onClick={() => { setCustomer(person); setTechnician(''); }}>{person.fullName} · @{person.username}</button>)}
    </div>}
    {customer && <form className="field-profile" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
      <div className="form-grid"><label>Job type<select value={skill} onChange={(event) => { setSkill(event.target.value); setTechnician(''); }}>
        {jobTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
      <label>Technician<select value={technician} onChange={(event) => setTechnician(event.target.value)}>
        <option value="">Assign automatically / queue</option>{eligible.map((person) => <option key={person.id} value={person.id}>{person.staff.name}</option>)}</select></label></div>
      {!eligible.length && <p className="muted">No available technician has this skill and coverage area.</p>}
      <label>Visit time (Pakistan)<input type="datetime-local" value={date} required onChange={(event) => setDate(event.target.value)}/></label>
      <label>Job notes<textarea value={notes} maxLength={1500} onChange={(event) => setNotes(event.target.value)}/></label>
      {save.isError && <p className="form-error" role="alert">{failure(save.error)}</p>}
      <button className="primary" disabled={save.isPending}>Create visit</button>
    </form>}
  </div>;
}

function TicketDetail({ row }) {
  const client = useQueryClient();
  const canManageTicket = useAuthStore((s) => s.staff.role === 'manager');
  const [reply, setReply] = useState('');
  const [selected, setSelected] = useState('');
  const [reason, setReason] = useState('');
  const ticket = useQuery({ queryKey: ['field-ticket', row.id], queryFn: () => get('/tickets/' + row.id) });
  const update = useMutation({ mutationFn: ({ action, data }) => api.post(base + '/tickets/' + row.id + '/' + action, data),
    onSuccess: (_, args) => {
      if (args.action === 'reply') setReply('');
      for (const queryKey of [['field-ticket', row.id], ['field-tickets'], ['technician-jobs']]) void client.invalidateQueries({ queryKey });
    },
  });
  if (ticket.isPending) return <LoadingState/>;
  if (ticket.isError) return <ErrorState error={ticket.error}/>;
  return <div className="field-ticket-detail">
    {ticket.data.messages.map((message, i) => <div key={i}><p><strong>{message.role === 'user' ? 'Customer' : message.staff ? 'Staff' : message.source === 'model' ? 'AI assistant' : message.source === 'notice' ? 'Service notice' : 'Assistant'}</strong>{message.content}</p>
      {message.invoice && <p className="muted">Bill status: {message.invoice.status}. Total Rs {message.invoice.totalPkr}, paid Rs {message.invoice.paidPkr}, balance Rs {message.invoice.balancePkr}. {(message.invoice.items || []).map((item) => `${item.label || item.kind} Rs ${item.amountPkr}`).join('; ')}</p>}
    </div>)}
    {ticket.data.waitingReason && <p role="status">{ticket.data.waitingReason}</p>}
    {canManageTicket && row.status === 'visit_requested' && (!row.job || row.job.status === 'cancelled') && <div className="field-actions">
      {ticket.data.suggestions.length ? <>
        <label>Suggested technicians<select value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Assign best match</option>{ticket.data.suggestions.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {entry.jobsToday} today</option>)}</select></label>
        <label>Selection reason (when choosing a technician)<input value={reason} onChange={(e) => setReason(e.target.value)} minLength={5}/></label><button className="primary" disabled={update.isPending || Boolean(selected && reason.trim().length < 5)} onClick={() => update.mutate({ action: 'assign', data: selected ? { technicianId: Number(selected), reason } : {} })}>Assign visit</button>
      </> : <p className="muted">No eligible repair technician covers this area today.</p>}
    </div>}
    {canManageTicket && row.status !== 'resolved' && <form onSubmit={(event) => { event.preventDefault(); update.mutate({ action: 'reply', data: { text: reply } }); }}>
      <label>Reply to customer<textarea value={reply} maxLength={1500} required onChange={(event) => setReply(event.target.value)}/></label>
      <button className="ghost" disabled={update.isPending || !reply.trim()}>Send reply</button>
    </form>}
    {update.isError && <p className="form-error" role="alert">{failure(update.error)}</p>}
  </div>;
}

export function TechnicianJobsPage() {
  const current = useAuthStore((state) => state.staff);
  const fieldOnly = current.role === 'technician';
  const canManage = !fieldOnly && (current.permissions?.find((entry) => entry.resource === 'technician_jobs' && entry.action === 'manage')?.isGranted ?? ['super_admin', 'admin', 'manager'].includes(current.role));
  const client = useQueryClient();
  const [view, setView] = useState('jobs');
  const [selectedProfile, setSelectedProfile] = useState('');
  const viewRecord = (id) => { setSelectedProfile(String(id)); setView('profiles'); };
  const [jobFilter, setJobFilter] = useState('today');
  const [ticketFilter, setTicketFilter] = useState('open');
  const jobs = useQuery({ queryKey: ['technician-jobs'], queryFn: () => get(''), refetchInterval: 15000 });
  const profiles = useQuery({ queryKey: ['field-profiles'], queryFn: () => get('/profiles'), enabled: canManage });
  const tickets = useQuery({ queryKey: ['field-tickets'], queryFn: () => get('/tickets'), enabled: canManage && view === 'tickets', refetchInterval: 10000 });
  const own = useQuery({ queryKey: ['technician-me'], queryFn: () => get('/me'), enabled: fieldOnly });
  const notifications = useQuery({ queryKey: ['technician-notifications'], queryFn: () => get('/notifications'), refetchInterval: 10000 });
  const [expanded, setExpanded] = useState(null);
  const refreshJobs = () => Promise.all(['technician-jobs', 'field-tickets', 'field-profiles'].map((key) => client.invalidateQueries({ queryKey: [key] })));
  const update = useMutation({ mutationFn: ({ id, status, completionNote, ...extra }) => api.patch(base + '/' + id, { status, completionNote, ...extra }), onSuccess: refreshJobs });
  const today = (jobs.data || []).filter((job) => sameDay(job.scheduledAt) || sameDay(job.startedAt) || sameDay(job.completedAt));
  const filtered = jobFilter === 'queue' ? (jobs.data || []).filter((j) => j.status === 'queued') : jobFilter === 'approvals' ? (jobs.data || []).filter((j) => ['awaiting_approval', 'approving'].includes(j.status)) : jobFilter === 'today' ? (jobs.data || []).filter((j) => sameDay(j.scheduledAt) || ['scheduled', 'in_progress', 'blocked', 'awaiting_approval', 'approving'].includes(j.status)) : jobFilter === 'completed' ? (jobs.data || []).filter((job) => job.status === 'completed') : jobs.data || [];
  const visibleTickets = (tickets.data || []).filter((row) => ticketFilter === 'all' || (row.status === 'resolved') === (ticketFilter === 'resolved'));
  const tabs = [['jobs', 'Jobs', ClipboardList], ['tickets', 'Support tickets', MessageSquare], ['profiles', 'Technician profiles', Wrench], ['assign', 'Assign a visit', CalendarDays], ['leave', 'Leave requests', CalendarDays], ['chat', 'Messages', MessageSquare], ['reports', 'Reports and logs', ClipboardList], ['calendar', 'Branch calendar', CalendarDays], ...(['super_admin', 'admin'].includes(current.role) ? [['register', 'Register technician', Wrench], ['email', 'Email access', MessageSquare]] : [])];

  return <div className="field-workspace">
    <PageHeader title={fieldOnly ? 'My field jobs' : 'Technician operations'} description={fieldOnly ? 'Review your visits, record progress and log completed work.' : 'Manage coverage, dispatch visits and follow customer support tickets.'}/>
    {(canManage || fieldOnly) && <nav className="field-tabs" aria-label="Technician operations">{(fieldOnly ? tabs.filter(([id]) => ['jobs', 'leave', 'chat', 'reports'].includes(id)) : tabs.filter(([id]) => !['chat', 'assign'].includes(id) || current.role === 'manager')).map(([id, label, Icon]) =>
      <button type="button" className="ghost" aria-pressed={view === id} key={id} onClick={() => setView(id)}><Icon size={17} aria-hidden="true"/>{label}</button>)}</nav>}
    {notifications.data && <p className="field-notice" role="status">{notifications.data.newJobs} assigned visits · {notifications.data.approvals} installation reviews · {notifications.data.pendingLeaves} pending leave requests · {notifications.data.unreadMessages} unread messages</p>}
    {view === 'leave' && <LeavePanel/>}
    {view === 'reports' && <PerformancePanel/>}
    {view === 'chat' && <ManagerChat own={own.data} people={profiles.data?.people || []} jobs={jobs.data || []}/>}
    {view === 'register' && profiles.data && <RegisterTechnician {...profiles.data} onSaved={refreshJobs} onViewRecord={viewRecord}/>}
    {view === 'email' && profiles.data && <TechnicianAccessPanel people={profiles.data.people} onViewRecord={viewRecord}/>}
    {view === 'calendar' && profiles.data && <BranchCalendar branches={profiles.data.branches} onSaved={refreshJobs}/>}
    {view === 'jobs' && <>
      <div className="field-stats">{[['Visits today', today.length], ['In progress', today.filter((job) => job.status === 'in_progress').length], ['Completed today', today.filter((job) => sameDay(job.completedAt)).length]].map(([label, value]) =>
        <div key={label}><span>{label}</span><strong>{jobs.data ? value : '—'}</strong></div>)}</div>
      <label className="field-filter">Job history<select value={jobFilter} onChange={(event) => setJobFilter(event.target.value)}>
        <option value="today">Today and unfinished work</option>{canManage && <><option value="queue">Waiting queue</option><option value="approvals">Installation approvals</option></>}<option value="all">All recent jobs</option><option value="completed">Completed jobs</option>
      </select></label>
      {jobs.isPending ? <LoadingState/> : jobs.isError ? <ErrorState error={jobs.error}/> : null}
      {update.isError && <p className="form-error" role="alert">{failure(update.error)}</p>}
      {jobs.isSuccess && filtered.length === 0 && <p className="panel muted">No jobs in this view.</p>}
      <div className="field-grid">{filtered.map((job) => <JobCard key={job.id} job={job} fieldOnly={fieldOnly} busy={update.isPending}
        people={profiles.data?.people || []} onSaved={refreshJobs} onUpdate={(id, status, completionNote, extra = {}) => update.mutate({ id, status, completionNote, ...extra })}/>)}</div>
    </>}
    {canManage && (view === 'profiles' || view === 'assign' && current.role === 'manager') && <>
      {profiles.isPending ? <LoadingState/> : profiles.isError ? <ErrorState error={profiles.error}/> : profiles.data.people.length === 0 ?
        <p className="panel muted">No technicians yet. An administrator can use Register technician to create the first account.</p> : view === 'assign' ?
          <NewJob people={profiles.data.people} onSaved={async () => { await refreshJobs(); setJobFilter('all'); setView('jobs'); }}/> :
          <><label>Select technician record<select value={selectedProfile} onChange={(e) => setSelectedProfile(e.target.value)}><option value="">All technicians</option>{profiles.data.people.map((p) => <option key={p.id} value={p.id}>{p.staff.name} · {p.staff.employeeCode || p.staff.username}</option>)}</select></label><div className="field-grid">{profiles.data.people.filter((p) => !selectedProfile || String(p.id) === selectedProfile).map((person) => <ProfileForm key={person.id + person.employmentStatus} person={person} areas={profiles.data.areas} branches={profiles.data.branches} managers={profiles.data.managers} onSaved={refreshJobs}/>)}</div></>}
    </>}
    {canManage && view === 'tickets' && <>
      <label className="field-filter">Ticket status<select value={ticketFilter} onChange={(event) => setTicketFilter(event.target.value)}>
        <option value="open">Open tickets</option><option value="resolved">Resolved tickets</option><option value="all">All recent tickets</option>
      </select></label>
      {tickets.isPending ? <LoadingState/> : tickets.isError ? <ErrorState error={tickets.error}/> : visibleTickets.length === 0 ?
        <p className="panel muted">No support tickets in this view.</p> : <div className="field-tickets">{visibleTickets.map((row) => <article className="panel" key={row.id}>
          <button className="field-disclosure" type="button" aria-expanded={expanded === row.id} onClick={() => setExpanded(expanded === row.id ? null : row.id)}>
            <span><small>{row.number} · {category[row.category]}</small><strong>{row.subject}</strong>
              <span>{row.customer.fullName}{row.customer.city ? ' · ' + row.customer.city : ''}</span></span>
            <StatusBadge value={row.status === 'resolved' ? 'resolved' : row.job?.status === 'cancelled' ? 'awaiting_assignment' : row.job?.status || row.state}/><ChevronRight size={17} aria-hidden="true"/>
          </button>
          {expanded === row.id && <TicketDetail row={row}/>}
        </article>)}</div>}
    </>}
  </div>;
}
