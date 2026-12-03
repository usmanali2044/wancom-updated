import { createHmac, randomUUID } from 'crypto';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { writeAudit } from '../../lib/audit.js';
import { withIdempotency } from '../../lib/idempotency.js';
import { asDecimalString, money } from '../../lib/money.js';
import { notifyCustomer } from '../../integrations/notification.client.js';
import { getOrSyncProfile, adjustCreditBalance } from '../billing-profiles/billing-profiles.service.js';
import { allocatePaymentToInvoice, getInvoice } from '../invoices/invoice.engine.js';
import { processServiceAction } from '../notifications/service-actions.service.js';
import { registerInitialInvoice } from '../../integrations/customer-service.client.js';
import { recordDealerCommission } from '../../integrations/admin-service.client.js';

const initiateSchema = z.object({
  customerId: z.coerce.number().int().positive(),
  invoiceId: z.coerce.number().int().positive().optional().nullable(),
  amount: z.coerce.number().positive().optional(),
  method: z.enum(['demo_card', 'jazzcash', 'easypaisa', 'bank_transfer', 'cash', 'cheque', 'credit']),
  idempotencyKey: z.string().min(8).max(120),
  createdByType: z.enum(['customer', 'staff', 'system']).default('customer'),
  createdById: z.string().optional().nullable(),
  advance: z.boolean().optional().default(false),
});

async function nextPaymentNumber() {
  const year = new Date().getUTCFullYear();
  const prefix = `PAY-${year}-`;
  const latest = await prisma.payment.findFirst({
    where: { paymentNumber: { startsWith: prefix } },
    orderBy: { paymentNumber: 'desc' },
  });
  const seq = latest ? Number(latest.paymentNumber.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(seq).padStart(6, '0')}`;
}

export function signDemoPayload(payload) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return createHmac('sha256', env.DEMO_GATEWAY_SECRET).update(body).digest('hex');
}

export function verifyDemoSignature(payload, signature) {
  const expected = signDemoPayload(payload);
  return Boolean(signature) && expected === signature;
}

export async function initiatePayment(input) {
  const data = initiateSchema.parse(input);
  const offline = ['cash', 'bank_transfer', 'cheque'].includes(data.method) && data.createdByType === 'staff';
  if (!offline && !env.DEMO_MODE) {
    throw Object.assign(new Error('Online checkout is unavailable'), { status: 503 });
  }

  return withIdempotency(data.idempotencyKey, 'payment_initiate', async () => {
    const profile = await getOrSyncProfile(data.customerId);
    let amount = data.amount != null ? money(data.amount) : null;
    let invoice = null;

    if (data.invoiceId) {
      invoice = await getInvoice(data.invoiceId);
      if (!invoice || invoice.customerId !== data.customerId) {
        throw Object.assign(new Error('Invoice not found for customer'), { status: 404 });
      }
      if (!['issued', 'partial', 'overdue'].includes(invoice.status)) {
        throw Object.assign(new Error('Invoice is not payable'), { status: 400 });
      }
      amount = amount == null ? money(invoice.balanceDue) : money(amount);
      if (amount <= 0 || amount > money(invoice.balanceDue)) {
        throw Object.assign(new Error('Invalid payment amount for invoice'), { status: 400 });
      }
      if (invoice.onboardingCustomerId) {
        if (!offline) throw Object.assign(new Error('Use hosted checkout or a verified staff collection for this invoice'), { status: 400 });
        if (amount !== money(invoice.balanceDue)) throw Object.assign(new Error('The initial invoice must be paid in full'), { status: 400 });
        await registerInitialInvoice(data.customerId, invoice.id);
      }
    } else if (data.advance || amount) {
      if (!amount || amount <= 0) throw Object.assign(new Error('Advance amount is required'), { status: 400 });
    } else {
      throw Object.assign(new Error('invoiceId or advance amount is required'), { status: 400 });
    }

    if (data.method === 'cash' && data.createdByType !== 'staff') {
      throw Object.assign(new Error('Cash payments require staff actor'), { status: 403 });
    }

    const paymentNumber = await nextPaymentNumber();
    const providerReference = `${offline ? 'COLLECTION' : 'DEMO'}-${data.method.toUpperCase()}-${randomUUID().slice(0, 8)}`;
    const payment = await prisma.payment.create({
      data: {
        paymentNumber,
        customerId: data.customerId,
        invoiceId: invoice?.id || null,
        amount: asDecimalString(amount),
        method: data.method,
        status: offline ? 'pending' : 'initiated',
        radiusUsername: profile.customerUsername,
        dealerId: profile.dealerId,
        branchId: profile.branchId,
        providerReference,
        idempotencyKey: data.idempotencyKey,
        createdByType: data.createdByType,
        createdById: data.createdById ? String(data.createdById) : null,
        city: profile.city,
      },
    });

    await prisma.paymentTransaction.create({
      data: {
        paymentId: payment.id,
        eventType: 'checkout_created',
        provider: data.method,
        providerReference,
        safeRequestJson: {
          invoiceId: invoice?.id || null,
          amount,
          method: data.method,
          demo: !offline,
        },
        safeResponseJson: {
          checkoutSessionId: providerReference,
          demoMode: !offline,
          allowedOutcomes: ['success', 'failed', 'pending', 'cancelled'],
        },
        signatureVerified: false,
      },
    });

    await writeAudit({
      actorType: data.createdByType,
      actorId: data.createdById,
      action: 'payment_initiated',
      entityType: 'payment',
      entityId: payment.id,
      safeMetadataJson: { method: data.method, amount, invoiceId: invoice?.id || null },
    });

    return {
      payment,
      checkout: {
        sessionId: providerReference,
        paymentId: payment.id,
        paymentNumber: payment.paymentNumber,
        amount,
        method: data.method,
        demoMode: !offline,
        status: payment.status,
        invoiceNumber: invoice?.invoiceNumber || null,
      },
    };
  });
}

async function applySuccessfulPayment(payment, evidence) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payments WHERE id = ${payment.id} FOR UPDATE`;
    const locked = await tx.payment.findUnique({ where: { id: payment.id } });
    if (!locked) throw Object.assign(new Error('Payment not found'), { status: 404 });
    if (locked.status === 'succeeded') return { payment: locked, duplicate: true };

    let allocation = null;
    let balanceBefore = 0;
    let balanceAfter = 0;
    if (locked.invoiceId) {
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${locked.invoiceId} FOR UPDATE`;
      const invoiceBefore = await tx.invoice.findUniqueOrThrow({ where: { id: locked.invoiceId } });
      balanceBefore = money(invoiceBefore.balanceDue);
      if (['stripe', 'safepay_sandbox'].includes(locked.method) && ['paid', 'void'].includes(invoiceBefore.status)) {
        balanceAfter = balanceBefore;
      } else {
        allocation = await allocatePaymentToInvoice(locked.invoiceId, locked.amount, tx);
        balanceAfter = money(allocation.invoice.balanceDue);
      }
      const remainder = money(locked.amount) - money(allocation?.applied || 0);
      if (remainder > 0) {
        await adjustCreditBalance(locked.customerId, remainder, tx);
        await tx.creditLedger.create({
          data: {
            customerId: locked.customerId,
            type: 'advance_payment',
            amount: asDecimalString(remainder),
            paymentId: locked.id,
            invoiceId: locked.invoiceId,
            reason: 'Overpayment credited',
            createdByType: 'system',
            createdById: 'payment_engine',
          },
        });
      }
    } else {
      const profileBefore = await tx.billingProfile.findUnique({ where: { customerId: locked.customerId } });
      balanceBefore = money(profileBefore?.creditBalance || 0);
      await adjustCreditBalance(locked.customerId, locked.amount, tx);
      balanceAfter = money(balanceBefore + money(locked.amount));
      await tx.creditLedger.create({
        data: {
          customerId: locked.customerId,
          type: 'advance_payment',
          amount: asDecimalString(locked.amount),
          paymentId: locked.id,
          reason: 'Advance payment',
          createdByType: 'system',
          createdById: 'payment_engine',
        },
      });
    }

    const updated = await tx.payment.update({
      where: { id: locked.id },
      data: {
        status: 'succeeded',
        receivedAt: new Date(),
        failureReason: null,
      },
    });

    await tx.billingTransaction.create({
      data: {
        paymentId: locked.id,
        customerId: locked.customerId,
        dealerId: locked.dealerId,
        transactionType: locked.invoiceId ? 'payment' : 'advance_payment',
        amount: locked.amount,
        description: locked.invoiceId ? `Payment ${locked.paymentNumber} applied to invoice ${locked.invoiceId}` : `Advance payment ${locked.paymentNumber}`,
        billingMonth: locked.invoiceId ? (await tx.invoice.findUnique({ where: { id: locked.invoiceId } }))?.billingMonth : null,
        balanceBefore: asDecimalString(balanceBefore),
        balanceAfter: asDecimalString(balanceAfter),
      },
    });

    if (evidence) {
      await tx.paymentTransaction.create({
        data: {
          paymentId: locked.id, provider: locked.method, providerReference: locked.providerReference,
          eventType: evidence.type, safeRequestJson: { eventId: evidence.id }, signatureVerified: true,
        },
      });
    }
    const action = allocation?.fullyPaid ? await tx.serviceAction.create({
      data: {
        customerId: locked.customerId, invoiceId: locked.invoiceId, action: 'activate',
        reason: `Invoice paid via ${locked.method}`,
      },
    }) : null;
    const profile = await tx.billingProfile.findUnique({ where: { customerId: locked.customerId } });
    await notifyCustomer({
      customerId: locked.customerId,
      invoiceId: locked.invoiceId,
      template: 'payment_success',
      email: profile?.email,
      message: `Payment ${locked.paymentNumber} of Rs ${locked.amount} succeeded.`,
    }, tx);
    await writeAudit({
      action: 'payment_succeeded',
      entityType: 'payment',
      entityId: locked.id,
      safeMetadataJson: { amount: money(locked.amount), invoiceId: locked.invoiceId },
    }, tx);
    return { payment: updated, allocation, action, duplicate: false };
  }, { isolationLevel: 'ReadCommitted' });
}

export async function recordStaffCollection(input) {
  const data = z.object({
    customerId: z.coerce.number().int().positive(), invoiceId: z.coerce.number().int().positive().optional(), amount: z.coerce.number().positive().optional(),
    method: z.enum(['cash', 'bank_transfer', 'cheque']), collectionNotes: z.string().max(1000).optional(), transactionReference: z.string().max(120).optional(),
    advance: z.boolean().optional().default(false), advanceMonths: z.coerce.number().int().min(1).max(24).optional(), actorId: z.coerce.number().int().positive(), actorDealerId: z.coerce.number().int().positive().optional().nullable(),
  }).parse(input);
  const profile = await getOrSyncProfile(data.customerId);
  if (data.actorDealerId && Number(profile.dealerId) !== Number(data.actorDealerId)) {
    throw Object.assign(new Error('Customer is outside your assigned dealer'), { status: 403 });
  }
  const initiated = await initiatePayment({ customerId: data.customerId, invoiceId: data.invoiceId, amount: data.amount, method: data.method, idempotencyKey: input.idempotencyKey || `collection-${data.customerId}-${Date.now()}`, createdByType: 'staff', createdById: String(data.actorId), advance: data.advance || Boolean(data.advanceMonths) });
  const payment = await prisma.payment.update({ where: { id: initiated.payment.id }, data: { collectedByStaff: data.actorId, collectedByDealer: data.actorDealerId || null, collectionNotes: data.collectionNotes || null, providerReference: data.transactionReference || initiated.payment.providerReference } });
  const confirmed = await settlePayment(payment);
  if (data.advanceMonths) {
    const periodFrom = new Date();
    const periodTo = new Date(periodFrom);
    periodTo.setUTCMonth(periodTo.getUTCMonth() + data.advanceMonths);
    await prisma.advancePayment.upsert({
      where: { paymentId: payment.id },
      create: { customerId: data.customerId, dealerId: payment.dealerId, paymentId: payment.id, monthsPaid: data.advanceMonths, amountPerMonth: asDecimalString(money(payment.amount) / data.advanceMonths), totalAmount: payment.amount, periodFrom, periodTo, monthsRemaining: data.advanceMonths },
      update: {},
    });
  }
  return confirmed;
}

export async function processDemoResult({ paymentId, outcome, signature, rawPayload }) {
  const payment = await prisma.payment.findUnique({ where: { id: Number(paymentId) } });
  if (!payment) throw Object.assign(new Error('Payment not found'), { status: 404 });

  const payload = rawPayload || {
    paymentId: Number(paymentId),
    outcome,
    providerReference: payment.providerReference,
  };
  if (!verifyDemoSignature(payload, signature)) {
    throw Object.assign(new Error('Invalid demo gateway signature'), { status: 401, code: 'INVALID_SIGNATURE' });
  }

  if (['succeeded', 'failed', 'cancelled'].includes(payment.status) && payment.status !== 'pending') {
    // Allow pending -> terminal; if already terminal, return current state (idempotent).
  }
  if (payment.status === 'succeeded' || payment.status === 'failed' || payment.status === 'cancelled') {
    return { payment, idempotent: true };
  }

  await prisma.paymentTransaction.create({
    data: {
      paymentId: payment.id,
      eventType: `demo_${outcome}`,
      provider: payment.method,
      providerReference: payment.providerReference,
      safeRequestJson: { outcome, demo: true },
      safeResponseJson: { accepted: true },
      signatureVerified: true,
    },
  });

  const profile = await prisma.billingProfile.findUnique({ where: { customerId: payment.customerId } });

  if (outcome === 'pending') {
    const updated = await prisma.payment.update({
      where: { id: payment.id },
      data: { status: 'pending' },
    });
    return { payment: updated, idempotent: false };
  }

  if (outcome === 'cancelled') {
    const updated = await prisma.payment.update({
      where: { id: payment.id },
      data: { status: 'cancelled', failureReason: 'Cancelled by payer' },
    });
    return { payment: updated, idempotent: false };
  }

  if (outcome === 'failed') {
    const updated = await prisma.payment.update({
      where: { id: payment.id },
      data: { status: 'failed', failureReason: 'Demo gateway reported failure' },
    });
    await notifyCustomer({
      customerId: payment.customerId,
      invoiceId: payment.invoiceId,
      template: 'payment_failed',
      email: profile?.email,
      message: `Payment ${payment.paymentNumber} failed. Please try again.`,
    });
    return { payment: updated, idempotent: false };
  }

  if (outcome !== 'success') {
    throw Object.assign(new Error('Unsupported demo outcome'), { status: 400 });
  }

  return settlePayment(payment);
}

export async function settlePayment(payment, evidence) {
  const result = await applySuccessfulPayment(payment, evidence);
  if (result.action) await processServiceAction(result.action);
  if (!result.duplicate && payment.dealerId) {
    try { await recordDealerCommission({ dealerId: payment.dealerId, paymentId: payment.id, customerId: payment.customerId, invoiceId: payment.invoiceId, collectedAmount: money(payment.amount) }); }
    catch (error) { console.error('Dealer commission sync failed', { paymentId: payment.id, message: error.message }); }
  }
  return { payment: result.payment, allocation: result.allocation, idempotent: result.duplicate };
}

export async function listPayments(filters = {}) {
  const page = Math.max(Number(filters.page) || 1, 1);
  const pageSize = Math.min(Math.max(Number(filters.pageSize) || 20, 1), 100);
  const where = {};
  if (filters.customerId) where.customerId = Number(filters.customerId);
  if (filters.dealerId) where.dealerId = Number(filters.dealerId);
  if (filters.dealerIds?.length) where.dealerId = { in: filters.dealerIds.map(Number) };
  if (filters.branchIds?.length) where.branchId = { in: filters.branchIds.map(Number) };
  if (filters.status) where.status = filters.status;
  if (filters.method) where.method = filters.method;
  if (filters.cities?.length) where.city = { in: filters.cities };
  if (filters.city) where.city = filters.city;
  if (filters.from || filters.to) {
    where.createdAt = {};
    if (filters.from) where.createdAt.gte = new Date(filters.from);
    if (filters.to) where.createdAt.lte = new Date(filters.to);
  }

  const [items, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: { transactions: { orderBy: { createdAt: 'desc' }, take: 5 }, invoice: true },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.payment.count({ where }),
  ]);
  return { items, total, page, pageSize, pages: Math.ceil(total / pageSize) };
}

export async function getPayment(id) {
  return prisma.payment.findUnique({
    where: { id: Number(id) },
    include: { transactions: { orderBy: { createdAt: 'asc' } }, invoice: { include: { items: true } } },
  });
}

export async function getCredit(customerId) {
  const profile = await getOrSyncProfile(customerId);
  const ledger = await prisma.creditLedger.findMany({
    where: { customerId: Number(customerId) },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return {
    customerId: Number(customerId),
    creditBalance: money(profile.creditBalance),
    ledger,
  };
}

export async function manualCreditAdjustment({ customerId, amount, reason, actorId, actorRole }) {
  const value = money(amount);
  if (!value) throw Object.assign(new Error('Amount is required'), { status: 400 });
  const profile = await getOrSyncProfile(customerId);
  const updated = await prisma.$transaction(async (tx) => {
    await adjustCreditBalance(customerId, value, tx);
    await tx.creditLedger.create({
      data: {
        customerId: Number(customerId),
        type: 'manual_adjustment',
        amount: asDecimalString(value),
        reason: reason || 'Manual credit adjustment',
        createdByType: 'staff',
        createdById: String(actorId),
      },
    });
    return tx.billingProfile.findUnique({ where: { customerId: Number(customerId) } });
  });
  await writeAudit({
    actorType: 'staff',
    actorId,
    actorRole,
    action: 'credit_adjusted',
    entityType: 'billing_profile',
    entityId: profile.id,
    safeMetadataJson: { amount: value, reason },
  });
  return { creditBalance: money(updated.creditBalance) };
}
