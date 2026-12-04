import type { QueryClient } from '@tanstack/react-query';
import { useUi, type CheckoutReturn } from '../store/ui';

export const checkoutReturnUrl = 'wancom://payments/return';

export function parseCheckoutReturn(url: string | null): CheckoutReturn | null {
  if (url === checkoutReturnUrl) return { invoiceId: null, outcome: 'unknown' };
  const match = url?.match(/^wancom:\/\/payments\/return\?invoiceId=([1-9]\d{0,9})&outcome=(success|cancelled|unknown)$/);
  if (!match) return null;
  const outcome = match[2] === 'success' || match[2] === 'cancelled' ? match[2] : 'unknown';
  return { invoiceId: Number(match[1]), outcome };
}

export function refreshBilling(cache: QueryClient) {
  useUi.setState({ billingRefreshUntil: Date.now() + 30_000 });
  return Promise.all(['bill', 'invoices', 'checkout-capabilities', 'checkout-invoice', 'payments', 'credit', 'me'].map(
    (key) => cache.invalidateQueries({ queryKey: [key] }),
  ));
}
