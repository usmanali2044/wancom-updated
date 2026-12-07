import test from 'node:test';
import assert from 'node:assert/strict';
import { supportSuspensions } from '../src/modules/invoices/support-access.js';
const now = new Date('2026-12-05T12:00:00Z');
const invoice = { invoiceNumber: 'INV-1', status: 'overdue', balanceDue: 100, radiusSuspended: true, graceDays: 3, dueAt: '2026-12-02T12:00:00Z' };
for (const [name, changes, expected] of [
  ['invoice due boundary and applied suspension', { dueAt: now }, 1],
  ['future bill', { dueAt: '2026-12-10' }, 0],
  ['legacy grace value does not defer an overdue suspension', { dueAt: '2026-12-04' }, 1],
  ['paid', { status: 'paid', balanceDue: 0 }, 0],
  ['zero balance', { balanceDue: 0 }, 0],
  ['void invoice', { status: 'void' }, 0],
  ['suspension not applied', { radiusSuspended: false }, 0],
  ['initial onboarding', { onboardingCustomerId: 5 }, 0],
  ['malformed date', { dueAt: 'bad' }, 0],
  ['partial unpaid after due date', { status: 'partial' }, 1],
]) test(name, () => assert.equal(supportSuspensions([{ ...invoice, ...changes }], now).length, expected));
test('checks all invoices, not just the oldest and exposes no profile data', () => {
  assert.deepEqual(supportSuspensions([{ ...invoice, radiusSuspended: false }, { ...invoice, email: 'private@example.com' }], now), [{ invoiceNumber: 'INV-1' }]);
});
