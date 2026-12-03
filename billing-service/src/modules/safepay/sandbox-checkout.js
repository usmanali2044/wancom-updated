export const sandboxOrigin = 'https://sandbox.api.getsafepay.com';

export function hostedCheckoutUrl({ tracker, passport, success, cancel }) {
  const url = new URL('/embedded/', sandboxOrigin);
  url.search = new URLSearchParams({
    tracker, tbt: passport, environment: 'sandbox', source: 'hosted',
    redirect_url: success, cancel_url: cancel,
  });
  return url.href;
}

export function matchesSandboxPayment(data, { token, merchant, amount }) {
  const tracker = data?.tracker ?? data;
  const quote = tracker?.purchase_totals?.quote_amount;
  const client = typeof tracker?.client === 'string' ? tracker.client : tracker?.client?.api_key;
  return tracker?.token === token && client === merchant && tracker.environment === 'sandbox' &&
    tracker.mode === 'payment' && tracker.state === 'TRACKER_ENDED' &&
    quote?.currency === 'PKR' && quote.amount === amount;
}
