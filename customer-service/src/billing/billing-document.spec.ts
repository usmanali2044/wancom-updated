import { billingDocument } from './billing-document';

describe('Billing documents', () => {
  it('prints actual charges, discounts and credit on the invoice', () => {
    const result = billingDocument('invoice', { invoiceNumber: 'WCM-123', customerId: 5, status: 'issued',
      items: [{ description: 'Student discount', lineTotal: -150 }], total: 1350, paidAmount: 100, creditApplied: 50, balanceDue: 1200 });
    const pdf = Buffer.from(result.base64, 'base64').toString('latin1');
    expect(result.filename).toBe('WANCOM-invoice-WCM-123.pdf');
    expect(pdf).toMatch(/^%PDF/);
    expect(pdf).toContain('Student discount');
    expect(pdf).toContain('PKR -150.00');
    expect(pdf).toContain('Balance due');
  });
  it('allows only successful receipts and labels sandbox payments', () => {
    expect(() => billingDocument('receipt', { status: 'pending' })).toThrow();
    expect(() => billingDocument('receipt', { status: 'refunded' })).toThrow();
    const result = billingDocument('receipt', { status: 'succeeded', paymentNumber: 'TEST-1', amount: 50,
      method: 'safepay_sandbox', providerReference: 'TEST-REFERENCE', invoice: { invoiceNumber: 'WCM-123' } });
    expect(Buffer.from(result.base64, 'base64').toString('latin1')).toEqual(expect.stringContaining('TEST MODE'));
  });
});
