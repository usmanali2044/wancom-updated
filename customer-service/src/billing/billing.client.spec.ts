import axios from 'axios';
import { BillingClient } from './billing.client';

jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('axios', () => ({ __esModule: true, default: { create: jest.fn() } }));

describe('Customer checkout capabilities', () => {
  function fixture(get: jest.Mock) {
    (axios.create as jest.Mock).mockReturnValue({ get });
    return new BillingClient({ get: () => undefined } as any);
  }

  it('passes Safepay availability to the mobile app with the authenticated customer identity', async () => {
    const capabilities = { stripeTestMode: false, safepayTestMode: true, safepayInvoiceId: 2 };
    const get = jest.fn().mockResolvedValue({ data: capabilities });
    expect(await fixture(get).checkoutCapabilities(5)).toEqual(capabilities);
    expect(get).toHaveBeenCalledWith('/internal/payments/checkout-capabilities', {
      headers: expect.objectContaining({ 'x-actor-role': 'customer', 'x-actor-id': '5' }),
    });
  });

  it('reports an outage instead of falsely declaring online payments disabled', async () => {
    const client = fixture(jest.fn().mockRejectedValue(new Error('Billing offline')));
    await expect(client.checkoutCapabilities(5)).rejects.toMatchObject({ status: 503 });
  });
});
