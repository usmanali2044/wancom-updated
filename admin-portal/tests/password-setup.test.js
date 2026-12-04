import assert from 'node:assert/strict';
import test from 'node:test';
import { passwordSetupClient, saveAppPassword } from '../src/lib/passwordSetup.js';

test('password setup uses the portal origin without a separate localhost API port or staff session', async () => {
  const original = passwordSetupClient.defaults.adapter;
  try {
    passwordSetupClient.defaults.adapter = async (config) => {
      assert.equal(passwordSetupClient.getUri(config), '/api/public/connections/password-setup');
      assert.equal(config.headers.Authorization, undefined);
      assert.deepEqual(JSON.parse(config.data), { token: 'a'.repeat(43), password: 'FixturePassword123!', confirmPassword: 'FixturePassword123!' });
      return { data: { ok: true, username: 'fixture.customer' }, status: 200, statusText: 'OK', headers: {}, config };
    };
    assert.deepEqual(await saveAppPassword('a'.repeat(43), 'FixturePassword123!', 'FixturePassword123!'), { ok: true, username: 'fixture.customer' });
  } finally { passwordSetupClient.defaults.adapter = original; }
});

test('invalid-link responses are preserved for the password form to display', async () => {
  const original = passwordSetupClient.defaults.adapter;
  try {
    passwordSetupClient.defaults.adapter = async () => { throw { response: { status: 400, data: { message: 'This setup link is expired.' } } }; };
    await assert.rejects(saveAppPassword('a'.repeat(43), 'FixturePassword123!', 'FixturePassword123!'), (error) => error.response.data.message === 'This setup link is expired.');
  } finally { passwordSetupClient.defaults.adapter = original; }
});
