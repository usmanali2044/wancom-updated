import assert from 'node:assert/strict';
import test from 'node:test';
import { allocatePaymentToInvoice } from '../src/modules/invoices/invoice.engine.js';

function fixture(status = 'issued', paidAmount = '0.00', balanceDue = '100.25') {
  const writes = [];
  const invoice = { id: 1, status, paidAmount, balanceDue };
  const tx = { invoice: {
    findUnique: async () => invoice,
    update: async ({ data }) => { writes.push(data); return { ...invoice, ...data }; },
  } };
  return { tx, writes };
}

test('a payment smaller than the remaining balance changes nothing', async () => {
  const { tx, writes } = fixture();
  for (const amount of [0, 50, 100.24]) {
    await assert.rejects(allocatePaymentToInvoice(1, amount, tx), { status: 400 });
  }
  assert.deepEqual(writes, []);
});

test('the exact remaining balance settles new, overdue, and historical partial invoices', async () => {
  for (const [status, paid] of [['issued', '0.00'], ['partial', '25.50'], ['overdue', '25.50']]) {
    const { tx } = fixture(status, paid);
    const result = await allocatePaymentToInvoice(1, '100.25', tx);
    assert.equal(result.fullyPaid, true);
    assert.equal(result.invoice.status, 'paid');
    assert.equal(result.invoice.paidAmount, status === 'issued' ? '100.25' : '125.75');
    assert.equal(result.invoice.balanceDue, '0.00');
  }
});
