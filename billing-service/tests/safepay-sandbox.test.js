import assert from 'node:assert/strict';
import test from 'node:test';
import { hostedCheckoutUrl, matchesSandboxPayment } from '../src/modules/safepay/sandbox-checkout.js';

const token = 'track_demo';
const merchant = 'sec_demo';
const amount = 335000;
const expected = { token, merchant, amount };
const paid = {
  token, client: merchant, environment: 'sandbox', mode: 'payment', state: 'TRACKER_ENDED',
  purchase_totals: { quote_amount: { currency: 'PKR', amount } },
};

test('checkout stays on Safepay sandbox and preserves loopback return parameters', () => {
  const success = 'http://127.0.0.1:3002/payments/return?invoiceId=3&outcome=success';
  const cancel = success.replace('success', 'cancelled');
  const url = new URL(hostedCheckoutUrl({ tracker: token, passport: 'example+/=', success, cancel }));
  assert.equal(url.origin, 'https://sandbox.api.getsafepay.com');
  assert.equal(url.pathname, '/embedded/');
  assert.equal(url.searchParams.get('environment'), 'sandbox');
  assert.equal(url.searchParams.get('tbt'), 'example+/=');
  assert.equal(url.searchParams.get('redirect_url'), success);
  assert.equal(url.searchParams.get('cancel_url'), cancel);
});

test('only a completed matching sandbox tracker can settle the invoice', () => {
  assert.equal(matchesSandboxPayment(paid, expected), true);
  assert.equal(matchesSandboxPayment({ tracker: paid }, expected), true);
  assert.equal(matchesSandboxPayment({ ...paid, client: { api_key: merchant } }, expected), true);
  assert.equal(matchesSandboxPayment({ ...paid, client: { api_key: 'other' } }, expected), false);
  assert.equal(matchesSandboxPayment(null, expected), false);
  for (const changes of [
    { state: 'TRACKER_STARTED' }, { state: 'TRACKER_FAILED' }, { environment: 'production' },
    { token: 'track_other' }, { client: 'sec_other' }, { mode: 'subscription' },
    { purchase_totals: { quote_amount: { currency: 'USD', amount } } },
    { purchase_totals: { quote_amount: { currency: 'PKR', amount: amount - 1 } } },
  ]) assert.equal(matchesSandboxPayment({ ...paid, ...changes }, expected), false);
});
