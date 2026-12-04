import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { connectionPath } from '../lib/publicConnections.js';
import { CoverageMap, pinFromFields } from './CoverageMap.jsx';
import { StatusBadge } from './StatusBadge.jsx';

const centres = {
  Islamabad: [33.6938, 73.0652],
  Rawalpindi: [33.5651, 73.0169],
  Karachi: [24.8607, 67.0011],
};

function CoverageForm({ location, area, onClose }) {
  const client = useQueryClient();
  const [form, setForm] = useState(() => ({
    name: area?.name ?? '', latitude: area?.coverageLatitude ?? '', longitude: area?.coverageLongitude ?? '',
    radius: area?.coverageRadiusMeters ?? 750, open: area?.isActive ?? true,
  }));
  const update = (field, value) => setForm((previous) => ({ ...previous, [field]: value }));
  const pin = pinFromFields(form.latitude, form.longitude);
  const [centre] = useState(() => pin ? [pin.latitude, pin.longitude] : centres[location.city]);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name, coverageLatitude: pin.latitude, coverageLongitude: pin.longitude,
        coverageRadiusMeters: Number(form.radius), isActive: form.open,
      };
      const path = '/locations/' + location.id + '/coverage';
      return area ? api.patch(path + '/' + area.id, body) : api.post(path, body);
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['locations'] }),
        client.invalidateQueries({ queryKey: ['public-connection-options'] }),
      ]);
      onClose();
    },
  });

  return <form className="stack" onSubmit={(event) => {
    event.preventDefault();
    if (pin && !save.isPending) save.mutate();
  }}>
    <h3>{area ? 'Edit coverage area' : 'Add coverage area'}</h3>
    <label>Area name<input required minLength={2} maxLength={100} value={form.name} onChange={(event) => update('name', event.target.value)}/></label>
    <p className="muted">Set the centre on the map, or enter its coordinates. The radius defines where customers can apply.</p>
    {centre && <CoverageMap center={centre} radiusMeters={Number(form.radius)} pin={pin} circleAtPin searchCity={location.city} label="Set the coverage centre"
      onChange={(point) => setForm((previous) => ({ ...previous, latitude: point.latitude, longitude: point.longitude }))}/>}
    <div className="form-grid">
      <label>Centre latitude<input type="number" required min="-90" max="90" step="any" value={form.latitude} onChange={(event) => update('latitude', event.target.value)}/></label>
      <label>Centre longitude<input type="number" required min="-180" max="180" step="any" value={form.longitude} onChange={(event) => update('longitude', event.target.value)}/></label>
      <label>Radius (metres)<input type="number" required min="50" max="20000" value={form.radius} onChange={(event) => update('radius', event.target.value)}/></label>
      <label>Online applications<select value={String(form.open)} onChange={(event) => update('open', event.target.value === 'true')}>
        <option value="true">Open</option><option value="false">Closed</option>
      </select></label>
    </div>
    {save.isError && <p className="form-error" role="alert">{save.error.response?.data?.message || 'Could not save coverage.'}</p>}
    <div className="header-actions">
      <button className="primary" disabled={!pin || save.isPending}>Save coverage</button>
      <button className="ghost" type="button" onClick={onClose} disabled={save.isPending}>Cancel</button>
    </div>
  </form>;
}

export function LocationCoverage({ location }) {
  const [editing, setEditing] = useState(null);
  const areas = location.branch?.areas ?? [];
  return <section className="panel stack" aria-labelledby="location-coverage-title">
    <div className="panel-heading">
      <div><span className="eyebrow">Direct WANCOM connections</span><h2 id="location-coverage-title">{location.name} coverage</h2></div>
      {editing === null && <button type="button" className="primary" onClick={() => setEditing('new')}>Add coverage area</button>}
    </div>
    {location.isActive ? <p className="muted">Applications go to the Admin queue and to the location’s branch manager once assigned.</p>
      : <p role="status">This location is inactive. Its areas won’t accept applications until the location is active.</p>}
    {editing !== null ? <CoverageForm key={editing === 'new' ? 'new' : editing.id} area={editing === 'new' ? null : editing} location={location} onClose={() => setEditing(null)}/>
      : areas.length === 0 ? <p className="muted">No coverage areas yet.</p> : <div className="location-list">
        {areas.map((area) => {
          const open = location.isActive && location.branch.isActive && area.isActive;
          return <article key={area.id}>
            <StatusBadge value={open ? 'open' : 'closed'}/>
            <div><strong>{area.name}</strong><small>{area.coverageRadiusMeters} m radius</small></div>
            <div className="header-actions">
              {open && <Link className="ghost" to={connectionPath({ city: location.city, areaId: area.id })}>View signup</Link>}
              <button className="ghost" type="button" onClick={() => setEditing(area)}>Edit</button>
            </div>
          </article>;
        })}
      </div>}
  </section>;
}
