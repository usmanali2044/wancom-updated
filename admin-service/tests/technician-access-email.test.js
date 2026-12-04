import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createTechnicianAccessEmail } from '../src/modules/technicians/access-email.js';
const person = { id: 4, staffId: 8, employmentStatus: 'active', staff: { id: 8, name: 'Fixture technician', username: 'tech.fixture', email: 'fixture@example.test', status: 'active', mustChangePassword: true } };
function fixture({ changed = 1, mailStatus = 'sent' } = {}) {
  const writes = []; const sent = []; const revocations = [];
  const tx = { staffUser: { updateMany: async (input) => { writes.push(input); return { count: changed }; } }, refreshToken: { updateMany: async (input) => { revocations.push(input); return { count: 1 }; } } };
  const send = createTechnicianAccessEmail({ database: { $transaction: async (fn) => fn(tx) },
    sendMail: async (staff, mail) => { sent.push({ staff, mail }); return { status: mailStatus }; }, hashPassword: async (value) => 'fixture-hash:' + createHash('sha256').update(value).digest('hex') });
  return { send, writes, sent, revocations };
}
test('access email sends a new temporary password for pending setup and only stores its hash', async () => {
  const f = fixture(); const result = await f.send(person);
  assert.deepEqual(result, { kind: 'temporary_password', welcomeEmail: { status: 'sent' } });
  assert.ok(f.sent[0].mail.password.length > 16); assert.notEqual(f.writes[0].data.passwordHash, f.sent[0].mail.password);
  assert.equal(f.writes[0].where.mustChangePassword, true); assert.ok(f.writes[0].data.temporaryPasswordExpiresAt > new Date());
  assert.equal(f.revocations.length, 1); assert.equal(result.password, undefined);
});
test('inactive or terminated technicians cannot receive access emails', async () => {
  for (const p of [{ ...person, employmentStatus: 'terminated' }, { ...person, staff: { ...person.staff, status: 'disabled' } }]) {
    const f = fixture(); await assert.rejects(f.send(p), /Only active/); assert.equal(f.writes.length, 0); assert.equal(f.sent.length, 0);
  }
});
test('concurrent account changes fail closed before mail delivery', async () => {
  const f = fixture({ changed: 0 }); await assert.rejects(f.send(person), /access changed/); assert.equal(f.sent.length, 0);
});
test('delivery failure is reported separately from the saved record', async () => {
  const f = fixture({ mailStatus: 'failed' }); const result = await f.send(person);
  assert.equal(result.welcomeEmail.status, 'failed'); assert.equal(f.writes.length, 1);
});
test('normal admin resend leaves completed accounts to self-service password recovery', async () => {
  const f = fixture(); await assert.rejects(f.send({ ...person, staff: { ...person.staff, mustChangePassword: false } }), /Forgot password/);
  assert.equal(f.writes.length, 0); assert.equal(f.sent.length, 0);
});
