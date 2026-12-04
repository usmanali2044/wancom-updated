import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { httpError } from '../../middleware/error-handler.js';
import { toPaisa } from '../../lib/money.js';
import { settlePayment } from '../payments/payments.service.js';
import { hostedCheckoutUrl, matchesSandboxPayment, sandboxOrigin } from './sandbox-checkout.js';

export function createSafepayService({ config = env, database = prisma, request = fetch, settle = settlePayment } = {}) {
  const merchant = config.SAFEPAY_SANDBOX_PUBLIC_KEY;
  const safepaySandboxEnabled = config.NODE_ENV !== 'production' && Boolean(merchant && config.SAFEPAY_SANDBOX_SECRET);

  async function provider(path, body) {
    let response;
    try {
      response = await request(new URL(path, sandboxOrigin), {
        method: body ? 'POST' : 'GET',
        headers: { 'x-sfpy-merchant-secret': config.SAFEPAY_SANDBOX_SECRET, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(5500),
      });
      if (response.ok) return (await response.json()).data;
    } catch {
      // Provider response bodies can include personal or authentication data.
    }
    throw httpError(502, 'Safepay test checkout is temporarily unavailable');
  }

  async function demoInvoice(customerId, invoiceId) {
    if (!safepaySandboxEnabled || (config.SAFEPAY_SANDBOX_INVOICE_ID && invoiceId !== config.SAFEPAY_SANDBOX_INVOICE_ID)) throw httpError(404, 'Sandbox invoice not found');
    const invoice = await database.invoice.findFirst({ where: { id: invoiceId, customerId } });
    if (!invoice) throw httpError(404, 'Sandbox invoice not found');
    return invoice;
  }

  async function sandboxInvoiceForCustomer(customerId) {
    if (!safepaySandboxEnabled) return null;
    const invoice = await database.invoice.findFirst({
      where: { ...(config.SAFEPAY_SANDBOX_INVOICE_ID ? { id: config.SAFEPAY_SANDBOX_INVOICE_ID } : {}), customerId,
        status: { in: ['issued', 'partial', 'overdue'] }, balanceDue: { gt: 0 } },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    return invoice?.id ?? null;
  }

  async function createSafepayCheckout(customerId, invoiceId) {
    const invoice = await demoInvoice(customerId, invoiceId);
    if (!['issued', 'partial', 'overdue'].includes(invoice.status) || toPaisa(invoice.balanceDue) <= 0) {
      throw httpError(409, 'Invoice is no longer payable');
    }
    const payment = await database.payment.upsert({
      where: { idempotencyKey: `safepay-sandbox:${invoiceId}` },
      create: {
        paymentNumber: `SFPY-${randomUUID().replaceAll('-', '')}`, customerId, invoiceId, amount: invoice.balanceDue,
        method: 'safepay_sandbox', status: 'pending', idempotencyKey: `safepay-sandbox:${invoiceId}`,
        radiusUsername: invoice.radiusUsername, city: invoice.city, dealerId: invoice.dealerId, branchId: invoice.branchId,
        createdByType: 'customer', createdById: String(customerId),
      },
      update: {},
    });
    const amount = toPaisa(payment.amount);
    if (payment.status !== 'pending' || amount !== toPaisa(invoice.balanceDue)) throw httpError(409, 'Sandbox checkout balance has changed');
    let tracker = payment.providerReference;
    if (!tracker) {
      const session = await provider('/order/payments/v3/', {
        merchant_api_key: merchant, mode: 'payment', intent: 'CYBERSOURCE',
        entry_mode: 'raw', currency: 'PKR', amount, include_fees: false,
        metadata: { order_id: payment.paymentNumber, source: 'wancom_sandbox' },
      });
      const started = session?.tracker;
      if (started?.environment !== 'sandbox' || started.client !== merchant || !/^track_[a-z0-9-]+$/i.test(started.token ?? '')) {
        throw httpError(502, 'Safepay returned an invalid test checkout');
      }
      await database.payment.updateMany({
        where: { id: payment.id, providerReference: null, status: 'pending' },
        data: { providerReference: started.token },
      });
      tracker = (await database.payment.findUniqueOrThrow({ where: { id: payment.id } })).providerReference;
    }
    const passport = await provider('/client/passport/v1/token', {});
    if (typeof passport !== 'string' || !tracker) throw httpError(502, 'Safepay returned an incomplete test checkout');
    const success = `http://127.0.0.1:${config.PORT}/payments/return?invoiceId=${invoiceId}&outcome=success`;
    const cancel = success.replace('outcome=success', 'outcome=cancelled');
    return { mode: 'test', url: hostedCheckoutUrl({ tracker, passport, success, cancel }) };
  }

  async function verifySafepayCheckout(customerId, invoiceId) {
    await demoInvoice(customerId, invoiceId);
    const payment = await database.payment.findUnique({ where: { idempotencyKey: `safepay-sandbox:${invoiceId}` } });
    if (!payment?.providerReference || payment.customerId !== customerId || payment.method !== 'safepay_sandbox') return { paid: false };
    if (payment.status === 'succeeded') return { paid: true };
    const data = await provider(`/reporter/api/v1/payments/${encodeURIComponent(payment.providerReference)}`);
    if (!matchesSandboxPayment(data, { token: payment.providerReference, merchant, amount: toPaisa(payment.amount) })) return { paid: false };
    await settle(payment, { id: payment.providerReference, type: 'safepay.sandbox.confirmed' });
    return { paid: true };
  }

  return { enabled: safepaySandboxEnabled, sandboxInvoiceForCustomer, createSafepayCheckout, verifySafepayCheckout };
}

const service = createSafepayService();
export const safepaySandboxEnabled = service.enabled;
export const sandboxInvoiceForCustomer = service.sandboxInvoiceForCustomer;
export const createSafepayCheckout = service.createSafepayCheckout;
export const verifySafepayCheckout = service.verifySafepayCheckout;
