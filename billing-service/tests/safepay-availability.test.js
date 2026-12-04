import assert from 'node:assert/strict';
import test from 'node:test';
import { createSafepayService } from '../src/modules/safepay/safepay.service.js';

function fixture(overrides = {}) {
  const config = { NODE_ENV: 'development', PORT: 3002, SAFEPAY_SANDBOX_PUBLIC_KEY: 'sec_fixture', SAFEPAY_SANDBOX_SECRET: 'fixture-secret', ...overrides };
  const invoice = { id: 27, customerId: 5, status: 'issued', balanceDue: '3300.00' };
  let payment;
  let state = 'TRACKER_STARTED';
  let settled = 0;
  let requests = 0;
  const database = {
    invoice: { findFirst: async ({ where, select }) => {
      const matches = where.customerId === invoice.customerId && (where.id == null || where.id === invoice.id)
        && (!where.status || where.status.in.includes(invoice.status)) && (!where.balanceDue || Number(invoice.balanceDue) > where.balanceDue.gt);
      return matches ? select ? { id: invoice.id } : invoice : null;
    } },
    payment: {
      upsert: async ({ create }) => payment ??= { id: 1, ...create },
      updateMany: async ({ data }) => Object.assign(payment, data),
      findUniqueOrThrow: async () => payment,
      findUnique: async () => payment,
    },
  };
  const service = createSafepayService({ config, database, settle: async () => { settled++; payment.status = 'succeeded'; },
    request: async (url) => {
      requests++;
      assert.equal(url.origin, 'https://sandbox.api.getsafepay.com');
      const tracker = { token: 'track_fixture', client: config.SAFEPAY_SANDBOX_PUBLIC_KEY, environment: 'sandbox', mode: 'payment', state,
        purchase_totals: { quote_amount: { currency: 'PKR', amount: 330000 } } };
      const data = url.pathname === '/order/payments/v3/' ? { tracker } : url.pathname === '/client/passport/v1/token' ? 'fixture-passport' : tracker;
      return { ok: true, json: async () => ({ data }) };
    },
  });
  return { service, invoice, database, setState: (value) => { state = value; }, settled: () => settled, requests: () => requests };
}

test('sandbox credentials enable new unpaid customer invoices without a fixed invoice ID', async () => {
  const f = fixture();
  assert.equal(f.service.enabled, true);
  assert.equal(await f.service.sandboxInvoiceForCustomer(5), 27);
  const checkout = await f.service.createSafepayCheckout(5, 27);
  assert.equal(checkout.mode, 'test');
  const url = new URL(checkout.url);
  assert.equal(url.origin, 'https://sandbox.api.getsafepay.com');
  assert.equal(url.searchParams.get('environment'), 'sandbox');
});

test('other customers cannot discover, create or verify checkout for an invoice they do not own', async () => {
  const f = fixture();
  assert.equal(await f.service.sandboxInvoiceForCustomer(6), null);
  await assert.rejects(f.service.createSafepayCheckout(6, 27), { status: 404 });
  await assert.rejects(f.service.verifySafepayCheckout(6, 27), { status: 404 });
  assert.equal(f.requests(), 0);
});

test('production, missing credentials and an optional invoice restriction still prevent checkout', async () => {
  for (const config of [{ NODE_ENV: 'production' }, { SAFEPAY_SANDBOX_SECRET: '' }, { SAFEPAY_SANDBOX_INVOICE_ID: 99 }]) {
    const f = fixture(config);
    assert.equal(await f.service.sandboxInvoiceForCustomer(5), null);
    await assert.rejects(f.service.createSafepayCheckout(5, 27), { status: 404 });
    assert.equal(f.requests(), 0);
  }
});

test('paid, void, draft and zero-balance invoices cannot open checkout', async () => {
  for (const status of ['paid', 'void', 'draft']) {
    const f = fixture(); f.invoice.status = status;
    assert.equal(await f.service.sandboxInvoiceForCustomer(5), null);
    await assert.rejects(f.service.createSafepayCheckout(5, 27), { status: 409 });
  }
  const f = fixture(); f.invoice.balanceDue = '0';
  await assert.rejects(f.service.createSafepayCheckout(5, 27), { status: 409 });
});

test('opening or closing unpaid checkout never settles an invoice; verified payment settles once', async () => {
  const f = fixture();
  await f.service.createSafepayCheckout(5, 27);
  assert.deepEqual(await f.service.verifySafepayCheckout(5, 27), { paid: false });
  assert.equal(f.settled(), 0);
  f.setState('TRACKER_ENDED');
  assert.deepEqual(await f.service.verifySafepayCheckout(5, 27), { paid: true });
  assert.deepEqual(await f.service.verifySafepayCheckout(5, 27), { paid: true });
  assert.equal(f.settled(), 1);
});
