import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useAuthStore } from '../stores/authStore.js';
import { PageHeader } from '../components/PageHeader.jsx';
import { LoadingState, ErrorState } from '../components/LoadingState.jsx';
import './technician-profile.css';

const display = (value) => value || 'Not recorded';
const label = (value) => value ? value.replaceAll('_', ' ') : 'Not recorded';
function Fields({ rows }) {
  return <dl className="tech-self-fields">{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{display(value)}</dd></div>)}</dl>;
}
export function TechnicianProfileDetails({ profile }) {
  const [failedPhoto, setFailedPhoto] = useState(null);
  const { staff, branch, manager } = profile;
  const skills = [...new Set((Array.isArray(profile.skills) ? profile.skills : []).map((skill) => ({ installation: 'Installation', repair: 'Repair / maintenance', maintenance: 'Repair / maintenance' })[skill] || label(skill)))];
  const availability = profile.employmentStatus !== 'active' || staff.status !== 'active' ? 'Unavailable' : profile.onLeave ? 'On approved leave' : profile.isAvailable ? 'Available for work' : 'Unavailable for assignment';
  return <div className="tech-self-profile">
    <section className="panel tech-self-identity" aria-label="Employee summary">
      {profile.photo && failedPhoto !== profile.photo ? <img className="tech-self-photo" src={profile.photo} alt={`${staff.name}'s profile`} onError={() => setFailedPhoto(profile.photo)}/> : <div className="tech-self-photo tech-self-initials" aria-label="No profile photo">{staff.name?.split(/\s+/).slice(0, 2).map((word) => word[0]).join('') || 'T'}</div>}
      <div><p className="tech-self-kicker">Technician</p><h2>{staff.name}</h2><p>{display(staff.employeeCode)}</p><span className="tech-self-availability">{availability}</span></div>
    </section>
    <section className="panel tech-self-section" aria-labelledby="personal-details"><h2 id="personal-details">Personal details</h2><Fields rows={[
      ['Full name', staff.name], ['CNIC', profile.cnic], ['Email', staff.email], ['Phone', staff.phone], ['Address', profile.address], ['Emergency contact', profile.emergencyContact],
    ]}/></section>
    <section className="panel tech-self-section" aria-labelledby="employment-details"><h2 id="employment-details">Employment & account</h2><Fields rows={[
      ['Employee ID', staff.employeeCode], ['Username', staff.username], ['Joining date', profile.joinedAt ? new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeZone: 'Asia/Karachi' }).format(new Date(profile.joinedAt)) : null],
      ['Employment status', label(profile.employmentStatus)], ['Account status', label(staff.status)], ['Reporting manager', manager?.name], ['Branch', branch?.name], ['Location', branch?.location?.name], ['City', branch?.city],
    ]}/></section>
    <section className="panel tech-self-section" aria-labelledby="coverage-details"><h2 id="coverage-details">Skills & service areas</h2>
      <h3>Skills</h3>{skills.length ? <ul className="tech-self-skills">{skills.map((skill) => <li key={skill}>{skill}</li>)}</ul> : <p>No skills assigned yet.</p>}
      <h3>Assigned service areas</h3>{profile.areas?.length ? <ul className="tech-self-areas">{profile.areas.map((area) => <li key={area.id}><strong>{area.name}</strong><span>{area.city || branch?.city || 'City not recorded'}{!area.isActive ? ' · Inactive area' : ''}</span></li>)}</ul> : <p>No service areas assigned yet. Contact your manager.</p>}
    </section>
    <p className="tech-self-help">Need to correct your details or update your photo? Contact your reporting manager. Your profile is managed by WANCOM staff.</p>
  </div>;
}
export function TechnicianProfilePage() {
  const staffId = useAuthStore((state) => state.staff?.id);
  const profile = useQuery({ queryKey: ['technician-me', staffId], queryFn: async () => (await api.get('/technician-jobs/me')).data });
  return <><PageHeader title="My profile" description="Your personal details, employment record and assigned coverage." actions={<button className="ghost" type="button" onClick={() => profile.refetch()} disabled={profile.isFetching}>{profile.isFetching ? 'Refreshing…' : 'Refresh profile'}</button>}/>
    {profile.isPending ? <LoadingState label="Loading your profile"/> : profile.isError ? <ErrorState error={profile.error}/> : profile.data ? <TechnicianProfileDetails profile={profile.data}/> : <p className="panel">Your profile is not available. Contact your manager.</p>}
  </>;
}
