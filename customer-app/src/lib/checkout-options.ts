export type CheckoutCapabilities = {
  safepayTestMode?: boolean;
  safepayInvoiceId?: number | null;
  stripeTestMode?: boolean;
};

export function checkoutProvider(capabilities: CheckoutCapabilities | undefined, invoiceId: number | null | undefined): 'safepay' | 'stripe' | null {
  if (typeof invoiceId !== 'number' || !Number.isSafeInteger(invoiceId) || invoiceId <= 0) return null;
  if (capabilities?.safepayTestMode || capabilities?.safepayInvoiceId === invoiceId) return 'safepay';
  return capabilities?.stripeTestMode ? 'stripe' : null;
}
