import { useEffect, useId, useRef, useState } from 'react';
import { MapPin, Search } from 'lucide-react';
import { api } from '../lib/api.js';

export function CoverageLocationSearch({ city, onSelect }) {
  const id = useId();
  const request = useRef(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => () => request.current?.abort(), []);

  async function search() {
    request.current?.abort();
    setResults([]); setMessage(''); setError('');
    if (query.trim().length < 3) { setLoading(false); setError('Enter at least 3 characters to search.'); return; }
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const { data } = await api.get('/locations/search', { params: { q: query.trim(), city }, signal: controller.signal });
      if (controller.signal.aborted) return;
      setResults(data.results);
      setMessage(data.results.length ? 'Choose a result to set the coverage centre.' : 'No places found. Try a nearby landmark or select a point on the map.');
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.response?.data?.message || 'Could not search locations. Try again or use the map.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <div className="coverage-location-search" aria-busy={loading}>
    <label htmlFor={id}>Search location in {city}</label>
    <div className="coverage-search-controls">
      <input id={id} type="search" autoComplete="off" maxLength={160} placeholder="Area, sector or landmark"
        value={query} aria-describedby={`${id}-status`} onChange={(event) => {
          request.current?.abort(); setLoading(false); setQuery(event.target.value); setResults([]); setMessage(''); setError('');
        }} onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); search(); }
        }}/>
      <button type="button" className="ghost" disabled={loading || query.trim().length < 3} onClick={search}>
        <Search size={17} aria-hidden="true"/>{loading ? 'Searching…' : 'Search'}
      </button>
    </div>
    <p id={`${id}-status`} className={error ? 'form-error' : 'muted'} role={error ? 'alert' : 'status'}>
      {error || (loading ? 'Searching locations…' : message || 'Search for a place, then adjust the pin on the map.')}
    </p>
    {results.length > 0 && <ul className="coverage-search-results" aria-label="Location search results">
      {results.map((result, index) => <li key={`${result.latitude}:${result.longitude}:${index}`}>
        <button type="button" onClick={() => {
          onSelect(result); setResults([]); setMessage(`Coverage centre set to ${result.label}. You can adjust the pin on the map.`);
        }}><MapPin size={18} aria-hidden="true"/><span>{result.label}</span></button>
      </li>)}
    </ul>}
    <small className="muted">Search by <a href="https://photon.komoot.io/" target="_blank" rel="noreferrer">Photon</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a></small>
  </div>;
}
