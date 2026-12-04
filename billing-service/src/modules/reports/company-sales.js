import { prisma } from '../../db/prisma.js';
import { env } from '../../config/env.js';
import { karachiParts } from '../../lib/dates.js';
import { toPaisa } from '../../lib/money.js';

const includesTestPayments = env.NODE_ENV !== 'production';
const methods = ['cash', 'cheque', 'bank_transfer', 'jazzcash', 'easypaisa'];
if (includesTestPayments) methods.push('safepay_sandbox', 'demo_card', 'stripe');
const bookedPayment = { status: 'succeeded', method: { in: methods } };
const invoiceStatuses = ['issued', 'partial', 'overdue', 'paid'];

export async function companySales(now = new Date(), branchId) {
  const scope = branchId === undefined ? {} : { branchId };
  const { year, month } = karachiParts(now);
  const months = Array.from({ length: 6 }, (_, index) => new Date(Date.UTC(year, month - 6 + index, 1)));
  const monthStart = (date) => new Date(date.getTime() - 5 * 60 * 60 * 1000);
  const [allTime, invoiceGroups, ...monthly] = await Promise.all([
    prisma.payment.groupBy({ by: ['branchId'], where: { ...bookedPayment, ...scope }, _sum: { amount: true } }),
    prisma.invoice.groupBy({
      by: ['branchId', 'city', 'status'],
      where: { ...scope, status: { in: invoiceStatuses } },
      _count: { _all: true },
      _sum: { balanceDue: true },
    }),
    ...months.map((date, index) => {
      const range = { gte: monthStart(date), lt: months[index + 1] ? monthStart(months[index + 1]) : now };
      return Promise.all([
        prisma.payment.groupBy({ by: ['branchId'], where: { ...bookedPayment, ...scope, receivedAt: range }, _sum: { amount: true } }),
        prisma.invoice.groupBy({
          by: ['branchId', 'city'],
          where: { ...scope, issuedAt: range, status: { in: invoiceStatuses } },
          _sum: { total: true }, _count: { _all: true },
        }),
      ]);
    }),
  ]);
  const amounts = (rows) => rows.map(({ branchId, _sum }) => ({ branchId, paisa: toPaisa(_sum.amount ?? 0) }));
  const invoices = invoiceGroups.map(({ branchId, city, status, _count, _sum }) => ({
    branchId, city, status, count: _count._all, balancePaisa: toPaisa(_sum.balanceDue ?? 0),
  }));
  return { includesTestPayments, invoices, allTime: amounts(allTime), months: months.map((date, index) => ({
    period: date.toISOString().slice(0, 7), rows: amounts(monthly[index][0]),
    billed: monthly[index][1].map(({ branchId, city, _sum, _count }) => ({
      branchId, city, paisa: toPaisa(_sum.total ?? 0), count: _count._all,
    })),
  })), asOf: now.toISOString() };
}

export async function cityMonthlyBilling({ city, branchIds, start, end, priorStart, priorEnd, asOf, branchOnly = false }) {
  const branchId = { in: branchIds };
  const cityScope = branchOnly ? { branchId } : { OR: [{ city }, { city: null, branchId }] };
  const invoiceScope = { ...cityScope, status: { in: invoiceStatuses } };
  const paymentScope = { ...bookedPayment, branchId };
  const [invoices, payments, priorInvoices, priorPayments, overdue] = await Promise.all([
    prisma.invoice.findMany({
      where: { ...invoiceScope, issuedAt: { gte: start, lt: end } },
      select: { invoiceNumber: true, customerName: true, branchId: true, issuedAt: true, dueAt: true,
        status: true, total: true, paidAmount: true, balanceDue: true },
      orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
    }),
    prisma.payment.groupBy({ by: ['method'], where: { ...paymentScope, receivedAt: { gte: start, lt: end } }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.invoice.aggregate({ where: { ...invoiceScope, issuedAt: { gte: priorStart, lt: priorEnd } }, _sum: { total: true } }),
    prisma.payment.aggregate({ where: { ...paymentScope, receivedAt: { gte: priorStart, lt: priorEnd } }, _sum: { amount: true } }),
    prisma.invoice.findMany({
      where: { ...cityScope, dueAt: { lt: asOf }, balanceDue: { gt: 0 }, status: { in: ['issued', 'partial', 'overdue'] } },
      select: { branchId: true, dueAt: true, balanceDue: true },
    }),
  ]);
  const aging = new Map();
  for (const row of overdue) {
    const days = Math.ceil((asOf - row.dueAt) / 86_400_000);
    const bucket = days <= 30 ? '1–30' : days <= 60 ? '31–60' : '61+';
    const key = `${row.branchId}:${bucket}`;
    const group = aging.get(key) ?? { branchId: row.branchId, bucket, count: 0, paisa: 0 };
    group.count++;
    group.paisa += toPaisa(row.balanceDue);
    aging.set(key, group);
  }
  return {
    invoices: invoices.map(({ total, paidAmount, balanceDue, ...row }) => ({
      ...row, billedPaisa: toPaisa(total), paidPaisa: toPaisa(paidAmount), balancePaisa: toPaisa(balanceDue),
    })),
    payments: payments.map(({ method, _sum, _count }) => ({ method, paisa: toPaisa(_sum.amount ?? 0), count: _count._all })),
    prior: { billedPaisa: toPaisa(priorInvoices._sum.total ?? 0), collectedPaisa: toPaisa(priorPayments._sum.amount ?? 0) },
    aging: [...aging.values()],
  };
}
