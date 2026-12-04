import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutProvider } from '../src/lib/checkout-options.ts';

test('Safepay is offered for new invoice IDs without a manually selected demo invoice', () => {
  assert.equal(checkoutProvider({ safepayTestMode: true }, 2), 'safepay');
  assert.equal(checkoutProvider({ safepayTestMode: true }, 99), 'safepay');
  assert.equal(checkoutProvider({ safepayTestMode: true, stripeTestMode: true }, 2), 'safepay');
});

test('a legacy invoice restriction applies only to that invoice', () => {
  assert.equal(checkoutProvider({ safepayInvoiceId: 2 }, 2), 'safepay');
  assert.equal(checkoutProvider({ safepayInvoiceId: 2 }, 3), null);
  assert.equal(checkoutProvider({ safepayInvoiceId: 2, stripeTestMode: true }, 3), 'stripe');
});

test('missing payment options or invoice IDs never silently choose Stripe', () => {
  for (const invoiceId of [undefined, null, 0, -1, NaN, 1.5]) assert.equal(checkoutProvider({ safepayTestMode: true }, invoiceId), null);
  assert.equal(checkoutProvider(undefined, 2), null);
  assert.equal(checkoutProvider({}, 2), null);
});
