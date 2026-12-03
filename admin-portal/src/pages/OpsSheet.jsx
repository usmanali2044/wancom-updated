import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { formatCount } from './opsModel.js';

const paidThrough = new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', dateStyle: 'medium' });

export function OpsSheet({ sheet, onClose }) {
  const [search, setSearch] = useState('');
  const [queued, setQueued] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    setSearch('');
    setQueued('');
    setPage(1);
  }, [sheet?.key]);
  useEffect(() => {
    const timer = setTimeout(() => { setQueued(search.trim()); setPage(1); }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (!sheet) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sheet, onClose]);
  const list = useQuery({
    queryKey: ['ops-sheet', sheet?.key, sheet?.params, queued, page],
    enabled: Boolean(sheet?.params),
    queryFn: async () => (await api.get('/customers', { params: { ...sheet.params, search: queued, page, pageSize: 20 } })).data,
  });
  if (!sheet) return null;
  const pages = list.data?.pages || 1;
  return <>
    <button className="ops-scrim" type="button" aria-label="Close details" onClick={onClose}/>
    <aside className="ops-sheet" role="dialog" aria-modal="true" aria-labelledby="ops-sheet-title" data-open="true">
      <header className="ops-sheet-head">
        <div>
          <h2 id="ops-sheet-title">{sheet.title}</h2>
          {sheet.kicker && <p>{sheet.kicker}</p>}
        </div>
        <button type="button" className="ops-close" onClick={onClose} autoFocus>Close</button>
      </header>
      <dl className="ops-spec">
        {sheet.spec.map((row) => <div key={row.label}>
          <dt title={row.hint}>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>)}
      </dl>
      {sheet.action && <Link className="ops-action" to={sheet.action.href}>{sheet.action.label}</Link>}
      {sheet.params && <div className="ops-sheet-list">
        <label className="ops-search">
          <span>Search</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, username, phone or full CNIC"/>
        </label>
        {list.isLoading && <p className="ops-empty">Loading subscribers</p>}
        {list.isError && <p className="ops-empty" role="alert">{list.error?.response?.data?.message || 'Could not load subscribers.'}</p>}
        {list.data && <>
          <p className="ops-sheet-count">{formatCount(list.data.total)} subscribers</p>
          {!list.data.items.length && <p className="ops-empty">No subscribers in this filter.</p>}
          <ul>
            {list.data.items.map((customer) => <li key={customer.id}>
              <Link to={`/customers/${customer.id}`}>
                <strong>{customer.fullName}</strong>
                <small>@{customer.username}</small>
              </Link>
              <span>{customer.city || '—'}</span>
              <StatusBadge value={customer.status}/>
              <span>{customer.expiresAt ? paidThrough.format(new Date(customer.expiresAt)) : '—'}</span>
            </li>)}
          </ul>
          {pages > 1 && <div className="ops-pager">
            <button type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Previous</button>
            <span>{page} / {pages}</span>
            <button type="button" disabled={page >= pages} onClick={() => setPage((current) => current + 1)}>Next</button>
          </div>}
        </>}
      </div>}
    </aside>
  </>;
}
