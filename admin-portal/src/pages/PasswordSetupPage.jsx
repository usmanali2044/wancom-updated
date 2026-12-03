import { useState } from 'react';
import axios from 'axios';
import { ConnectionLayout } from '../components/ConnectionLayout.jsx';
import { api } from '../lib/api.js';

export function PasswordSetupPage() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [saving, setSaving] = useState(false);
  const validLink = /^[A-Za-z0-9_-]{43}$/.test(token);

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setError('Use a password of at most 72 UTF-8 bytes.');
      return;
    }
    setSaving(true);
    try {
      const { data } = await axios.post('/public/connections/password-setup', { token, password, confirmPassword }, {
        baseURL: api.defaults.baseURL,
      });
      setUsername(data.username);
      setPassword('');
      setConfirmPassword('');
      window.history.replaceState(window.history.state, '', window.location.pathname);
    } catch (err) {
      setError(err.response?.data?.message || 'The password could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return <ConnectionLayout title="Create your app password | WANCOM">
    <section className="connection-section">
      <form className="connection-form" onSubmit={submit}>
        <h1>Create your app password</h1>
        {username ? <p role="status">Password saved. Open the WANCOM app and sign in as <strong>{username}</strong>.</p>
          : !validLink ? <p>Open the setup link from your welcome email. If it expired, ask staff to resend it or use Forgot Password in the app.</p>
            : <>
              <p>Use at least 8 characters. You will use this password to sign in to the WANCOM app.</p>
              <div className="connection-inputs">
                <label>New password<input className="connection-control" type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={password} onChange={(event) => setPassword(event.target.value)}/></label>
                <label>Confirm password<input className="connection-control" type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)}/></label>
              </div>
              {error && <p className="connection-error" role="alert">{Array.isArray(error) ? error.join(' ') : error}</p>}
              <button className="connection-button" disabled={saving}>{saving ? 'Saving…' : 'Save password'}</button>
            </>}
      </form>
    </section>
  </ConnectionLayout>;
}
