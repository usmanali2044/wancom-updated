import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { api, signOut } from '../lib/api.js';
import { useAuthStore } from '../stores/authStore.js';
import './operator-access.css';
const publicApi = axios.create({ baseURL: '/api', timeout: 20000 });
export function StaffPasswordPage({ change = false }) {
  const [params] = useSearchParams(); const token = params.get('token');
  const [form, setForm] = useState({ email: '', currentPassword: '', password: '', confirmPassword: '' });
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [done, setDone] = useState(false);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (change) {
        await api.post('/auth/change-password', { currentPassword: form.currentPassword, password: form.password, confirmPassword: form.confirmPassword });
        try { await signOut(); } finally { useAuthStore.getState().clearSession(); }
        setMessage('Password saved. Sign in with your new password.'); setDone(true);
      } else if (token) {
        await publicApi.post('/auth/reset-password', { token, password: form.password, confirmPassword: form.confirmPassword });
        setMessage('Password saved. Sign in with your new password.'); setDone(true);
      } else {
        const { data } = await publicApi.post('/auth/forgot-password', { email: form.email }); setMessage(data.message);
      }
      setForm({ email: '', currentPassword: '', password: '', confirmPassword: '' });
    } catch (cause) { setError(cause.response?.data?.message || 'The password service is unavailable. Try again.'); }
    finally { setBusy(false); }
  }
  return <main className="operator-access"><div className="operator-access-main"><form className="operator-access-form" onSubmit={submit}>
    <span className="operator-portal-label">WANCOM staff portal</span><h1>{change ? 'Choose your new password' : token ? 'Reset your password' : 'Forgot password'}</h1>
    <p>{change ? 'Replace your temporary password to open your technician workspace.' : 'Password recovery for technician accounts.'}</p>
    {!done && <>{!change && !token ? <label>Registered email<input type="email" required maxLength={160} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })}/></label> : <>
      {change && <label>Temporary / current password<input type="password" autoComplete="current-password" required value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}/></label>}
      <label>New password<input type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })}/></label>
      <label>Confirm password<input type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={form.confirmPassword} onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}/></label>
    </>}<button className="operator-sign-in" disabled={busy}>{busy ? 'Saving…' : change || token ? 'Save password' : 'Email reset link'}</button></>}
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    <Link to="/login">Back to sign in</Link>
  </form></div></main>;
}
