import express from 'express';
import { randomBytes } from 'node:crypto';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { requireServiceSecret } from './middleware/internal-auth.js';
import { requestContext } from './middleware/request-context.js';
import { errorHandler, notFound } from './middleware/error-handler.js';
import { supportBillingMcp } from './modules/support-billing/mcp.routes.js';
import { invoicesRouter } from './modules/invoices/invoices.routes.js';
import { paymentsRouter } from './modules/payments/payments.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { jobsRouter } from './modules/jobs-api/jobs.routes.js';
import { demoGatewayRouter } from './modules/demo-gateway/demo-gateway.routes.js';
import { asyncHandler } from './lib/async-handler.js';
import { handleStripeEvent, parseStripeEvent, stripeCheckoutEnabled } from './modules/stripe/stripe.service.js';
import { safepaySandboxEnabled } from './modules/safepay/safepay.service.js';
import { env } from './config/env.js';

export const app = express();
app.set('trust proxy', 1);

app.use(pinoHttp({
  redact: [
    'req.headers.authorization',
    'req.headers["x-service-secret"]',
    'req.headers["x-demo-signature"]',
    'req.headers["stripe-signature"]',
  ],
}));
app.use(helmet());
app.use(cors({ origin: false }));
if (stripeCheckoutEnabled) {
  app.post('/webhooks/stripe', express.raw({ type: 'application/json', limit: '256kb' }), asyncHandler(async (req, res) => {
    const event = parseStripeEvent(req.body, req.get('stripe-signature'));
    await handleStripeEvent(event);
    res.sendStatus(204);
  }));
}
if (stripeCheckoutEnabled || safepaySandboxEnabled) {
  app.get('/payments/return', (req, res) => {
    const nonce = randomBytes(16).toString('base64');
    const { invoiceId, outcome } = req.query;
    const hasInvoice = typeof invoiceId === 'string' && /^[1-9]\d{0,9}$/.test(invoiceId);
    const result = outcome === 'success' || outcome === 'cancelled' ? outcome : 'unknown';
    const appLink = `wancom://payments/return${hasInvoice ? `?invoiceId=${invoiceId}&outcome=${result}` : ''}`;
    res.set({
      'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
      'Referrer-Policy': 'no-referrer',
    }).type('html').send(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Return to WANCOM</title>
<h1>Return to WANCOM</h1>
<p>Open Pay Bill in the app to check your invoice status.</p>
<p><a href="${appLink.replace('&', '&amp;')}">Open the WANCOM app</a></p>
<script nonce="${nonce}">
  if (/Android/i.test(navigator.userAgent)) window.location.replace('${appLink}');
</script>
</html>`);
  });
}
app.use(express.json({ limit: '1mb' }));
app.use(requestContext);
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 1000 }));

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'billing-service',
    onlineGatewayEnabled: stripeCheckoutEnabled || safepaySandboxEnabled,
    safepayTestMode: safepaySandboxEnabled,
    collectionMethods: ['cash', 'bank_transfer', 'cheque'],
    timezone: process.env.APP_TIMEZONE || 'Asia/Karachi',
  });
});

// Demo webhook verifies HMAC; no service secret required (provider-style).
if (env.DEMO_MODE) {
  app.use('/internal/demo-gateway', rateLimit({ windowMs: 60 * 1000, limit: 60 }), demoGatewayRouter);
}

// The MCP router authenticates its internal callers before accepting customer scope.
app.use('/internal/support-billing/mcp', supportBillingMcp);

// All other internal APIs require shared service secret.
app.use('/internal', requireServiceSecret);
app.use('/internal/invoices', invoicesRouter);
app.use('/internal/payments', paymentsRouter);
app.use('/internal/reports', reportsRouter);
app.use('/internal/jobs', jobsRouter);

app.use(notFound);
app.use(errorHandler);
