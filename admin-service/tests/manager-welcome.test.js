import assert from 'node:assert/strict';
import test from 'node:test';
import { managerWelcomeEmail } from '../src/mail/manager-welcome-template.js';
import { createAdminWelcomeSender, createDealerWelcomeSender, createManagerWelcomeSender } from '../src/mail/manager-welcome.js';

const config = { MAIL_HOST: 'mail.privateemail.com', MAIL_PORT: 465, MAIL_USER: 'support@example.test', MAIL_PASS: 'smtp-test-secret', MAIL_FROM: 'WANCOM Support <support@example.test>', STAFF_PORTAL_URL: 'https://portal.example.test' };
const staff = { id: 42, name: 'Branch Manager', username: 'branch.manager', email: 'manager@example.test', role: 'manager', status: 'active', locations: [{ location: { name: 'F-6', city: 'Islamabad' } }] };

test('welcome email escapes account fields in HTML and preserves the exact password in plain text', () => {
  const message = managerWelcomeEmail({ ...staff, name: '<img src=x onerror=alert(1)>', password: `A<&"'12345`, location: 'F-6 & F-7', portalUrl: config.STAFF_PORTAL_URL });
  assert.ok(!message.html.includes('<img src=x'));
  assert.ok(message.html.includes('&lt;img src=x'));
  assert.ok(message.html.includes('A&lt;&amp;&quot;&#39;12345'));
  assert.ok(message.text.includes(`Password: A<&"'12345`));
  assert.ok(message.html.includes('https://portal.example.test/login'));
  assert.ok(message.html.includes('F-6 &amp; F-7'));
});

test('email-only accounts can sign in with their email, and unsafe portal links are rejected', () => {
  const message = managerWelcomeEmail({ ...staff, username: null, password: 'sample-password', portalUrl: 'http://localhost:5173' });
  assert.ok(message.text.includes('Username: manager@example.test'));
  assert.ok(message.text.includes('http://localhost:5173/login'));
  for (const portalUrl of ['javascript:alert(1)', 'http://untrusted.example.test']) {
    assert.throws(() => managerWelcomeEmail({ ...staff, portalUrl }), /HTTPS/);
  }
});

test('active managers receive credentials through TLS SMTP; password is not returned to the API', async () => {
  let options, mail;
  const send = createManagerWelcomeSender({ config, transportFactory: (o) => {
    options = o;
    return { sendMail: async (m) => { mail = m; return { accepted: [staff.email], rejected: [] }; } };
  } });
  assert.deepEqual(await send(staff, 'manager-test-password'), { status: 'sent' });
  assert.equal(options.secure, true);
  assert.equal(mail.to, staff.email);
  assert.equal(mail.from, config.MAIL_FROM);
  assert.ok(mail.text.includes('branch.manager'));
  assert.ok(mail.text.includes('manager-test-password'));
  assert.ok(mail.text.includes('F-6 · Islamabad'));
  assert.equal(mail.disableFileAccess, true);
});

test('missing SMTP configuration, disabled accounts and other roles do not attempt delivery', async () => {
  const transportFactory = () => assert.fail('Unexpected SMTP connection');
  const send = createManagerWelcomeSender({ config, transportFactory });
  assert.deepEqual(await send({ ...staff, role: 'admin' }, 'sample'), { status: 'not_applicable' });
  assert.deepEqual(await send({ ...staff, status: 'disabled' }, 'sample'), { status: 'not_applicable' });
  const missing = createManagerWelcomeSender({ config: { ...config, MAIL_PASS: '' }, transportFactory });
  assert.deepEqual(await missing(staff, 'sample'), { status: 'not_configured' });
});

test('SMTP failures return a delivery failure without throwing after account creation or logging credentials', async () => {
  const logs = [];
  const send = createManagerWelcomeSender({ config, transportFactory: () => ({ sendMail: async () => { throw Object.assign(new Error('Private SMTP response'), { code: 'EAUTH' }); } }) });
  assert.deepEqual(await send(staff, 'secret-password', { warn: (...args) => logs.push(args) }), { status: 'failed' });
  assert.ok(!JSON.stringify(logs).includes('secret-password'));
  assert.ok(!JSON.stringify(logs).includes('Private SMTP response'));
  const rejected = createManagerWelcomeSender({ config, transportFactory: () => ({ sendMail: async () => ({ accepted: [], rejected: [staff.email] }) }) });
  assert.deepEqual(await rejected(staff, 'sample'), { status: 'failed' });
});

test('dealer owners receive their exact login credentials and the Dealer Portal link', async () => {
  const owner = { role: 'dealer_owner', status: 'active', name: 'Sample Owner', username: 'sample.dealer',
    email: 'dealer@example.test', businessName: 'Sample & Company' };
  let mail;
  const send = createDealerWelcomeSender({ config, transportFactory: () => ({
    sendMail: async (message) => { mail = message; return { accepted: [owner.email] }; },
  }) });
  const password = 'Dealer<&Test123';
  assert.deepEqual(await send(owner, password), { status: 'sent' });
  assert.equal(mail.to, owner.email);
  assert.match(mail.subject, /dealer portal access/i);
  assert.ok(mail.text.includes('Username: sample.dealer'));
  assert.ok(mail.text.includes('Password: ' + password));
  assert.ok(mail.text.includes('https://portal.example.test/dealer/login'));
  assert.ok(mail.html.includes('Sample &amp; Company'));
  assert.ok(mail.html.includes('Dealer&lt;&amp;Test123'));
  assert.deepEqual(await send(staff, password), { status: 'not_applicable' });
});

test('admins receive their exact credentials and the staff portal sign-in link', async () => {
  const admin = { id: 43, role: 'admin', status: 'active', name: 'Sample Admin', username: 'sample.admin', email: 'admin@example.test' };
  let mail;
  const send = createAdminWelcomeSender({ config, transportFactory: () => ({
    sendMail: async (message) => { mail = message; return { accepted: [admin.email] }; },
  }) });
  const password = 'Admin<&Test123';
  assert.deepEqual(await send(admin, password), { status: 'sent' });
  assert.equal(mail.to, admin.email);
  assert.match(mail.subject, /admin portal access/i);
  assert.ok(mail.text.includes('Username: sample.admin'));
  assert.ok(mail.text.includes('Password: ' + password));
  assert.ok(mail.text.includes('https://portal.example.test/login'));
  assert.ok(!mail.text.includes('Assigned location'));
  assert.deepEqual(await send({ ...admin, status: 'disabled' }, password), { status: 'not_applicable' });
});
