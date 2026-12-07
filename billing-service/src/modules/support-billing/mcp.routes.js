import { Router } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { requireServiceSecret, requireCustomerActor } from '../../middleware/internal-auth.js';
import { customerBillingSummary } from '../invoices/invoice.engine.js';

async function invoiceDetails(customerId) {
  const invoice = await prisma.invoice.findFirst({
    where: { customerId, status: { in: ['issued', 'partial', 'paid', 'overdue'] } },
    orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
    select: {
      invoiceNumber: true, billingMonth: true, dueAt: true, status: true,
      total: true, paidAmount: true, balanceDue: true,
      items: {
        orderBy: { id: 'asc' }, take: 31,
        select: { type: true, description: true, lineTotal: true },
      },
      payments: {
        where: { customerId, status: 'succeeded' },
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], take: 5,
        select: { amount: true, receivedAt: true },
      },
    },
  });
  if (!invoice) return null;
  return {
    invoiceNumber: invoice.invoiceNumber,
    billingMonth: invoice.billingMonth,
    dueAt: invoice.dueAt.toISOString(),
    status: invoice.status,
    totalPkr: Number(invoice.total),
    paidPkr: Number(invoice.paidAmount),
    balancePkr: Number(invoice.balanceDue),
    items: invoice.items.slice(0, 30).map((item) => ({
      kind: item.type, label: item.description, amountPkr: Number(item.lineTotal),
    })),
    moreItems: invoice.items.length > 30,
    recentPayments: invoice.payments.map((payment) => ({
      amountPkr: Number(payment.amount), receivedAt: payment.receivedAt?.toISOString() ?? null,
    })),
  };
}

async function lastPaymentDetails(customerId) {
  const payment = await prisma.payment.findFirst({
    where: { customerId, status: { in: ['succeeded', 'refunded'] } },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    select: {
      status: true, amount: true, receivedAt: true,
      invoice: { select: {
        customerId: true, invoiceNumber: true, status: true, paidAt: true,
        billingPeriodStart: true, billingPeriodEnd: true,
        items: { where: { type: 'package', lineTotal: { gt: 0 } }, take: 1, select: { id: true } },
      } },
    },
  });
  if (!payment) return null;
  const invoice = payment.invoice?.customerId === customerId ? payment.invoice : null;
  return {
    status: payment.status,
    amountPkr: Number(payment.amount),
    receivedAt: payment.receivedAt?.toISOString() ?? null,
    invoice: invoice ? {
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      paidAt: invoice.paidAt?.toISOString() ?? null,
      periodStart: invoice.billingPeriodStart.toISOString(),
      periodEnd: invoice.billingPeriodEnd.toISOString(),
      includesPackage: invoice.items.length > 0,
    } : null,
  };
}

export const supportBillingMcp = Router();
supportBillingMcp.use(requireServiceSecret, requireCustomerActor);
supportBillingMcp.post('/', asyncHandler(async (req, res) => {
  const customerId = Number(req.actor.actorId);
  if (!/^[1-9]\d*$/.test(String(req.actor.actorId)) || !Number.isSafeInteger(customerId) || customerId > 2147483647) {
    return res.status(403).json({ message: 'Valid customer actor required' });
  }
  // Tool arguments cannot select an account. The server uses only the authenticated actor.
  const server = new McpServer({ name: 'wancom-support-billing', version: '1.0.0' });
  server.registerTool('get_customer_billing', {
    description: 'Read the authenticated customer billing summary and optionally their latest issued invoice.',
    inputSchema: z.strictObject({ includeInvoice: z.boolean().optional(), includeLastPayment: z.boolean().optional(), includeAdvance: z.boolean().optional() }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async ({ includeInvoice, includeLastPayment, includeAdvance }) => {
    const [summary, invoice, lastPayment, advances] = await Promise.all([
      customerBillingSummary(customerId),
      includeInvoice ? invoiceDetails(customerId) : null,
      includeLastPayment ? lastPaymentDetails(customerId) : null,
      includeAdvance ? prisma.$queryRaw`
        SELECT ledger.amount FROM credit_ledger ledger
        INNER JOIN payments payment ON payment.id = ledger.payment_id AND payment.customer_id = ledger.customer_id
        WHERE ledger.customer_id = ${customerId} AND ledger.type = 'advance_payment'
          AND payment.status = 'succeeded' AND ledger.amount > 0
        ORDER BY ledger.created_at DESC, ledger.id DESC LIMIT 1
      ` : null,
    ]);
    const result = {
      currentlyDuePkr: summary.currentlyDuePkr,
      openInvoiceCount: summary.openInvoiceCount,
      supportSuspensions: summary.supportSuspensions,
      invoice,
      lastPayment,
      ...(includeAdvance ? {
        advance: {
          availableCreditPkr: summary.creditBalance,
          latestAdvancePkr: advances[0] ? Number(advances[0].amount) : null,
        },
      } : {}),
    };
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.set('Cache-Control', 'no-store');
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } finally {
    await server.close();
  }
}));
supportBillingMcp.all('/', (_req, res) => res.set('Allow', 'POST').sendStatus(405));
