import assert from 'node:assert/strict';
import test from 'node:test';
import { technicianEmail, createTechnicianMailSender } from '../src/mail/technician-mail.js';
const config = { MAIL_USER: 'support@example.test', MAIL_PASS: 'fixture-secret', MAIL_HOST: 'mail.privateemail.com', MAIL_PORT: 465, STAFF_PORTAL_URL: 'http://localhost:5173' };
const staff = { id: 1, name: 'Technician <script>alert(1)</script>', username: 'tech.fixture', email: 'technician@example.test' };
test('technician welcome contains emailed username, temporary password and login link with escaped HTML', () => {
  const message = technicianEmail({ ...staff, password: 'Fixture<&Password', portalUrl: config.STAFF_PORTAL_URL });
  assert.match(message.text, /Username: tech.fixture/); assert.match(message.text, /Temporary password: Fixture<&Password/);
  assert.match(message.html, /http:\/\/localhost:5173\/login/); assert.ok(!message.html.includes('<script>')); assert.match(message.html, /Fixture&lt;&amp;Password/); assert.match(message.text, /48 hours/);
});
test('technician access uses TLS SMTP and reports delivery without returning credentials', async () => {
  let settings; let email;
  const send = createTechnicianMailSender({ config, transportFactory: (s) => { settings = s; return { sendMail: async (m) => { email = m; return { accepted: [staff.email] }; } }; } });
  assert.deepEqual(await send(staff, { password: 'Fixture!Password' }), { status: 'sent' });
  assert.equal(settings.secure, true); assert.equal(email.to, staff.email); assert.equal(email.from, config.MAIL_USER); assert.match(email.text, /Fixture!Password/);
});
test('reset email uses a single-use link without an existing password; delivery errors log no secret', async () => {
  const resetUrl = 'http://localhost:5173/staff-password?token=fixture';
  const message = technicianEmail({ ...staff, resetUrl }); assert.match(message.text, /30 minutes/); assert.match(message.text, /token=fixture/); assert.ok(!message.text.includes('Temporary password:'));
  const logs = [];
  const send = createTechnicianMailSender({ config, transportFactory: () => ({ sendMail: async () => { throw Object.assign(new Error('secret response'), { code: 'EAUTH' }); } }) });
  assert.deepEqual(await send(staff, { password: 'Fixture!Password' }, { warn: (...args) => logs.push(args) }), { status: 'failed' });
  assert.ok(!JSON.stringify(logs).includes('Fixture!Password')); assert.ok(!JSON.stringify(logs).includes('fixture-secret'));
});
