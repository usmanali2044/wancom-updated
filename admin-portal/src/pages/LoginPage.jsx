import { useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { signIn } from '../lib/api.js';
import { isDealerRole } from '../lib/access.js';
import { useAuthStore } from '../stores/authStore.js';
import './operator-access.css';

function loginError(error) {
  const status = error.response?.status;
  if (!status || status >= 500) return 'The sign-in service is unavailable. Try again in a moment.';
  if (status === 429) return 'Too many sign-in attempts. Wait a few minutes and try again.';
  if (status === 400 || status === 401) return 'Check your email or username and password, then try again.';
  return error.response?.data?.message || 'Unable to sign in.';
}

export function LoginPage({ dealerPortal = false }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const staff = useAuthStore((state) => state.staff);
  const { state } = useLocation();
  const portal = dealerPortal ? 'Dealer portal' : 'Staff portal';
  const home = isDealerRole(staff?.role) ? '/dealer/dashboard' : '/dashboard';
  const returnTo = state?.returnTo;
  if (staff) {
    const internalPath = typeof returnTo === 'string' && /^\/(?![\/\\])[^\\]*$/.test(returnTo);
    return <Navigate to={internalPath ? returnTo : home} replace/>;
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await signIn({ email: form.email.trim(), password: form.password }, dealerPortal);
    } catch (cause) {
      setForm((current) => ({ ...current, password: '' }));
      setShowPassword(false);
      setError(loginError(cause));
    } finally {
      setBusy(false);
    }
  }

  return <div className="operator-access">
    <header className="operator-access-header">
      <Link to="/" aria-label="WANCOM homepage"><img src="/assets/wancom-logo.png" alt="WANCOM" width="140" height="53"/></Link>
      <Link className="operator-home-link" to="/"><ArrowLeft size={16} aria-hidden="true"/> Back to home</Link>
    </header>
    <main className="operator-access-main">
      <form className="operator-access-form" onSubmit={submit} aria-busy={busy}>
        <div className="operator-access-intro">
          <span className="operator-portal-label">{portal}</span>
          <h1>Sign in to WANCOM</h1>
          <p>Use your assigned {dealerPortal ? 'dealer' : 'staff'} account.</p>
        </div>
        <label htmlFor="operator-identity">Email or username</label>
        <input id="operator-identity" name="username" type="text" inputMode="text" autoCapitalize="none"
          autoComplete="username" spellCheck={false} maxLength={160} required disabled={busy}
          value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })}/>
        <label htmlFor="operator-password">Password</label>
        <div className="operator-password">
          <input id="operator-password" name="password" type={showPassword ? 'text' : 'password'}
            autoComplete="current-password" maxLength={512} required disabled={busy}
            value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })}/>
          <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
            onClick={() => setShowPassword((current) => !current)}>
            {showPassword ? <EyeOff size={19} aria-hidden="true"/> : <Eye size={19} aria-hidden="true"/>}
          </button>
        </div>
        {error && <p className="operator-access-error" role="alert">{error}</p>}
        <button type="submit" className="operator-sign-in" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={18} aria-hidden="true"/>
        </button>
        {dealerPortal && <Link className="operator-new-connection" to="/apply">Apply for a connection <ArrowRight size={17} aria-hidden="true"/></Link>}
        <div className="operator-access-links">
          <Link to={dealerPortal ? '/login' : '/dealer/login'} state={state}>
            {dealerPortal ? 'Staff sign in' : 'Dealer sign in'}
          </Link>
          <a href="https://www.wancom.net.pk/contact-us/">Contact WANCOM</a>
        </div>
      </form>
    </main>
  </div>;
}
