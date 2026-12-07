import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Plus } from 'lucide-react';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { LocationCoverage } from '../components/LocationCoverage.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { CityLabel, CityMark, isKnownCity } from '../components/CityMark.jsx';
import { OpsLedger } from '../components/OpsLedger.jsx';
import { formatCount } from './opsModel.js';

const emptyLocation = { code: '', name: '', city: 'Islamabad' };

export function LocationsPage() {
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [form, setForm] = useState(emptyLocation);
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const query = useQuery({ queryKey: ['locations'], queryFn: async () => (await api.get('/locations')).data });
  const create = useMutation({
    mutationFn: (location) => api.post('/locations', location),
    onSuccess: ({ data }) => { setSelectedId(data.id); setShowCreate(false); setForm(emptyLocation); setReview(null); setError(''); qc.invalidateQueries({ queryKey: ['locations'] }); },
    onError: (failure) => setError(failure.response?.data?.message || failure.message),
  });
  function closeCreate() {
    setReview(null);
    setError('');
    setShowCreate(false);
  }

  function reviewLocation(event) {
    event.preventDefault();
    if (review || create.isPending) return;
    const name = form.name.trim();
    const code = form.code.trim();
    if (name.length < 2 || code.length < 2) {
      setError('Enter a location name and short code with at least two characters each.');
      return;
    }
    setError('');
    setReview({ ...form, name, code });
  }

  function confirmLocation() {
    if (!review || create.isPending) return;
    setError('');
    create.mutate(review);
  }

  const selected = query.data?.find((location) => location.id === selectedId);
  return <>
    <PageHeader eyebrow="Service footprint" title="Locations" description="Create locations and publish the areas where customers can apply for WANCOM internet." actions={<button className="primary" onClick={() => setShowCreate(true)}><Plus size={17}/>Add location</button>}/>
    {query.data && <OpsLedger tiles={[
      { id: 'locations', label: 'Locations', value: formatCount(query.data.length) },
      { id: 'active', label: 'Active', value: formatCount(query.data.filter((location) => location.isActive).length) },
      ...['Islamabad', 'Karachi', 'Rawalpindi'].map((city) => ({ id: city, label: <CityLabel city={city} size={16} />, value: formatCount(query.data.filter((location) => location.city === city).length) })),
    ]}/>}
    <section className="panel">
      <span className="eyebrow">Configured regions</span>
      {query.isLoading ? <LoadingState/> : query.error ? <ErrorState error={query.error}/> :
        <div className="location-list">{query.data.map((location) =>
          <article key={location.id}>
            <span className="location-icon">{isKnownCity(location.city) ? <CityMark city={location.city} plain /> : <MapPin/>}</span>
            <div><strong>{location.name}</strong><small>{location.code} · {location.city || location.name}</small></div>
            <div className="header-actions">
              <StatusBadge value={location.isActive ? 'active' : 'disabled'}/>
              <button className="ghost" type="button" onClick={() => setSelectedId(location.id)} aria-pressed={selectedId === location.id}>
                Manage coverage
              </button>
            </div>
          </article>
        )}</div>}
    </section>
    {selected && <LocationCoverage key={selected.id} location={selected}/>}
    {showCreate && <div className="modal-backdrop">
      <form className="modal" onSubmit={reviewLocation} role="dialog" aria-modal="true" aria-labelledby="create-location-title">
        <div className="panel-heading">
          <div><span className="eyebrow">Coverage setup</span><h2 id="create-location-title">{review ? 'Confirm location' : 'New location'}</h2></div>
          <button type="button" className="ghost" onClick={closeCreate} disabled={create.isPending}>Close</button>
        </div>
        {review ? <>
          <dl><dt>Location name</dt><dd>{review.name}</dd><dt>Short code</dt><dd>{review.code}</dd><dt>Parent city</dt><dd>{review.city}</dd></dl>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button type="button" className="primary wide" disabled={create.isPending} onClick={confirmLocation}>
            {create.isPending ? 'Saving…' : 'Confirm and save'}
          </button>
          <button type="button" className="ghost wide" disabled={create.isPending} onClick={() => { setReview(null); setError(''); }}>Back to edit</button>
        </> : <>
          <div className="form-grid">
            <label>Location name<input required minLength={2} maxLength={80} placeholder="e.g. Gulberg" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}/></label>
            <label>Short code<input required minLength={2} maxLength={10} placeholder="e.g. GUL" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })}/></label>
            <label>Parent city<select value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })}><option>Islamabad</option><option>Karachi</option><option>Rawalpindi</option></select></label>
          </div>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button type="submit" className="primary wide">Review location</button>
        </>}
      </form>
    </div>}
  </>;
}
