import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import { json, Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/async-handler.js';
import { audit } from '../../lib/audit.js';
import { prisma } from '../../lib/prisma.js';
import { allowRoles, hasPermission, requirePermission, scopedDealerIds } from '../../middleware/auth.js';

export const bandwidthRouter = Router();
const rateKey = 'dealer_bandwidth_pkr_per_mbps';
const admins = allowRoles('super_admin', 'admin');
const accounts = ['dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'];
const idSchema = z.coerce.number().int().positive();
const money = z.number().positive().max(99_999).multipleOf(0.01);
const monthFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit' });
const monthAt = (date = new Date()) => {
  const parts = Object.fromEntries(monthFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}`;
};
function addMonth(month) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7);
}
const fail = (status, message) => Object.assign(new Error(message), { status });
const monthlyAmount = (mbps, rate) => new Prisma.Decimal(rate).mul(mbps);
const receiptMax = 3 * 1024 * 1024;
const receiptSchema = z.string().max(4 * Math.ceil(receiptMax / 3)).optional();

function receiptImage(encoded) {
  if (encoded === undefined) return null;
  const image = Buffer.from(encoded, 'base64');
  if (image.length > receiptMax || !image.length || image.toString('base64') !== encoded) {
    throw fail(400, 'Upload a receipt image up to 3 MB');
  }
  const hex = image.subarray(0, 8).toString('hex');
  const mimeType = hex === '89504e470d0a1a0a' ? 'image/png'
    : hex.startsWith('ffd8ff') ? 'image/jpeg'
    : image.length >= 12 && image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp'
    : null;
  if (!mimeType) throw fail(400, 'Receipt image must be a JPG, PNG or WebP');
  return { image, mimeType };
}

export const dealerAccessSchema = z.object({
  username: z.string().trim().min(3).max(100).transform((value) => value.toLowerCase()),
  email: z.string().trim().email().max(160).transform((value) => value.toLowerCase()),
  password: z.string().min(8).refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes'),
});

async function availableRate(db) {
  const row = await db.systemConfig.findUnique({ where: { key: rateKey } });
  return row && money.safeParse(Number(row.value)).success ? Number(row.value) : null;
}

async function lockedDealer(tx, id) {
  await tx.$queryRaw`SELECT id FROM dealers WHERE id = ${id} FOR UPDATE`;
  const dealer = await tx.dealer.findUnique({ where: { id }, select: { id: true, businessName: true, dueDateDay: true, status: true } });
  if (!dealer) throw fail(404, 'Dealer not found');
  return dealer;
}

function requireDealer(user, id, write = false) {
  if (accounts.includes(user.role) && user.dealerId === id && (!write || ['dealer_owner', 'dealer_admin', 'billing_staff'].includes(user.role))) return;
  const scope = scopedDealerIds(user);
  if (!write && ['super_admin', 'admin', 'finance'].includes(user.role) && (!scope.length || scope.includes(id))) return;
  throw fail(403, 'Dealer outside your scope');
}

export async function issueMonthlyDealerBills() {
  const month = monthAt();
  const dealers = await prisma.dealer.findMany({
    where: { bandwidthRequests: { some: { status: 'approved', effectiveMonth: { lte: month } } },
      bandwidthBills: { none: { month } } },
    select: { id: true },
  });
  for (const { id } of dealers) {
    await prisma.$transaction(async (tx) => {
      const dealer = await lockedDealer(tx, id);
      await createDueBandwidthBills(tx, dealer, month);
    });
  }
}

export async function bandwidthSummaries(db, dealerIds) {
  const dealerId = { in: dealerIds };
  const [current, pending, totals] = await Promise.all([
    db.dealerBandwidthBill.findMany({ where: { dealerId, month: monthAt() }, select: { dealerId: true, mbps: true, amount: true } }),
    db.dealerBandwidthRequest.groupBy({ by: ['dealerId'], where: { dealerId, status: 'pending' }, _count: { _all: true } }),
    db.dealerBandwidthBill.groupBy({ by: ['dealerId'], where: { dealerId }, _sum: { amount: true, paidAmount: true } }),
  ]);
  const plans = new Map(current.map((row) => [row.dealerId, row]));
  const requests = new Map(pending.map((row) => [row.dealerId, row._count._all]));
  const balances = new Map(totals.map(({ dealerId: id, _sum }) => [id, _sum.amount.minus(_sum.paidAmount).toString()]));
  return new Map(dealerIds.map((id) => [id, {
    mbps: plans.get(id)?.mbps ?? null, currentBill: plans.get(id)?.amount ?? null,
    pending: requests.get(id) ?? 0, balance: balances.get(id) ?? '0',
  }]));
}

export async function createDueBandwidthBills(tx, dealer, currentMonth = monthAt()) {
  const plans = await tx.dealerBandwidthRequest.findMany({
    where: { dealerId: dealer.id, status: 'approved', effectiveMonth: { lte: currentMonth } },
    orderBy: { effectiveMonth: 'asc' },
  });
  if (!plans.length) return null;
  const latestBill = await tx.dealerBandwidthBill.findFirst({ where: { dealerId: dealer.id }, orderBy: { month: 'desc' }, select: { month: true } });
  const rows = [];
  let index = 0;
  for (let month = latestBill ? addMonth(latestBill.month) : plans[0].effectiveMonth; month <= currentMonth; month = addMonth(month)) {
    while (plans[index + 1]?.effectiveMonth <= month) index++;
    const { mbps, unitRate } = plans[index];
    rows.push({ dealerId: dealer.id, month, mbps, unitRate, amount: monthlyAmount(mbps, unitRate),
      dueDate: new Date(`${month}-${String(dealer.dueDateDay).padStart(2, '0')}T00:00:00Z`) });
  }
  if (rows.length) await tx.dealerBandwidthBill.createMany({ data: rows, skipDuplicates: true });
  return plans.at(-1);
}

bandwidthRouter.get('/review-queue', allowRoles('super_admin', 'admin', 'finance'), requirePermission('dealers', 'read'), asyncHandler(async (req, res) => {
  const ids = scopedDealerIds(req.user);
  const scope = ids.length ? { dealerId: { in: ids } } : {};
  const dealer = { select: { id: true, businessName: true, code: true } };
  const [payments, requests] = await Promise.all([
    prisma.dealerIspPayment.findMany({
      where: { ...scope, verificationStatus: 'pending' }, orderBy: { id: 'asc' },
      select: { id: true, dealer, amount: true, transactionRef: true, paymentRef: true, forMonth: true,
        paymentMethod: true, createdAt: true, receipt: { select: { paymentId: true } } },
    }),
    prisma.dealerBandwidthRequest.findMany({
      where: { ...scope, status: 'pending' }, orderBy: { id: 'asc' },
      select: { id: true, dealer, mbps: true, unitRate: true, note: true, createdAt: true },
    }),
  ]);
  res.set('Cache-Control', 'no-store').json({
    payments: payments.map(({ receipt, ...row }) => ({ ...row, hasReceipt: Boolean(receipt) })),
    requests,
    canVerify: hasPermission(req.user, 'dealers', 'verify_payment'),
    canReview: ['super_admin', 'admin'].includes(req.user.role) && hasPermission(req.user, 'dealers', 'manage'),
  });
}));

bandwidthRouter.get('/bandwidth-rate', admins, asyncHandler(async (_req, res) => res.json({ rate: await availableRate(prisma) })));
bandwidthRouter.put('/bandwidth-rate', allowRoles('super_admin'), asyncHandler(async (req, res) => {
  const { rate } = z.object({ rate: money }).parse(req.body);
  await prisma.$transaction(async (tx) => {
    const value = String(rate);
    await tx.systemConfig.upsert({ where: { key: rateKey }, create: { key: rateKey, value, valueType: 'number', updatedBy: req.user.id },
      update: { value, updatedBy: req.user.id } });
    await audit(req, 'dealer.bandwidth_rate_updated', 'system_config', rateKey, { rate }, tx);
  });
  res.json({ rate });
}));

bandwidthRouter.get('/:id/bandwidth', asyncHandler(async (req, res) => {
  const dealerId = idSchema.parse(req.params.id);
  requireDealer(req.user, dealerId);
  const snapshot = await prisma.$transaction(async (tx) => {
    const dealer = await lockedDealer(tx, dealerId);
    const month = monthAt();
    const plan = await createDueBandwidthBills(tx, dealer, month);
    const [rate, requests, bills, payments] = await Promise.all([
      availableRate(tx),
      tx.dealerBandwidthRequest.findMany({ where: { dealerId }, orderBy: { id: 'desc' }, take: 30 }),
      tx.dealerBandwidthBill.findMany({ where: { dealerId }, orderBy: { month: 'desc' } }),
      tx.dealerIspPayment.findMany({ where: { dealerId }, orderBy: { id: 'desc' }, take: 50,
        include: { receipt: { select: { paymentId: true } } } }),
    ]);
    return { dealer, month, nextMonth: addMonth(month), plan, rate, requests, bills,
      payments: payments.map(({ receipt, ...row }) => ({ ...row, hasReceipt: Boolean(receipt) })) };
  });
  res.set('Cache-Control', 'no-store').json(snapshot);
}));

bandwidthRouter.get('/:id/bandwidth/bills/:billId', asyncHandler(async (req, res) => {
  const dealerId = idSchema.parse(req.params.id);
  requireDealer(req.user, dealerId);
  const bill = await prisma.dealerBandwidthBill.findFirst({
    where: { id: idSchema.parse(req.params.billId), dealerId },
    include: {
      dealer: { select: { id: true, code: true, businessName: true, city: true } },
      payments: {
        select: { paymentRef: true, transactionRef: true, paymentDate: true, amount: true, verificationStatus: true },
        orderBy: [{ paymentDate: 'asc' }, { id: 'asc' }],
      },
    },
  });
  if (!bill) throw fail(404, 'Bandwidth bill not found');
  const { dealer, payments, ...statement } = bill;
  res.set('Cache-Control', 'private, no-store').json({ dealer, bill: statement, payments });
}));

bandwidthRouter.post('/:id/bandwidth/requests', asyncHandler(async (req, res) => {
  const dealerId = idSchema.parse(req.params.id);
  requireDealer(req.user, dealerId, true);
  const { mbps, note } = z.object({ mbps: z.number().int().min(1).max(100_000), note: z.string().trim().max(400).optional() }).parse(req.body);
  const request = await prisma.$transaction(async (tx) => {
    const dealer = await lockedDealer(tx, dealerId);
    if (['disabled', 'suspended'].includes(dealer.status)) throw fail(409, 'This dealer cannot request a plan while suspended or disabled');
    const rate = await availableRate(tx);
    if (rate === null) throw fail(409, 'WANCOM has not configured a bandwidth rate yet');
    if (await tx.dealerBandwidthRequest.findFirst({ where: { dealerId, status: 'pending' }, select: { id: true } })) {
      throw fail(409, 'A bandwidth request is already awaiting review');
    }
    if (await tx.dealerBandwidthRequest.findFirst({ where: { dealerId, status: 'approved', effectiveMonth: { gt: monthAt() } }, select: { id: true } })) {
      throw fail(409, 'A bandwidth change is already approved for next month');
    }
    const activePlan = await tx.dealerBandwidthRequest.findFirst({
      where: { dealerId, status: 'approved', effectiveMonth: { lte: monthAt() } },
      orderBy: { effectiveMonth: 'desc' }, select: { mbps: true },
    });
    if (activePlan?.mbps === mbps) throw fail(400, 'Enter a different Mbps value to request a plan change');
    const next = await tx.dealerBandwidthRequest.create({ data: { dealerId, mbps, note, unitRate: rate } });
    await audit(req, 'dealer.bandwidth_requested', 'dealer_bandwidth_request', next.id, { dealerId, mbps }, tx);
    return next;
  });
  res.status(201).json(request);
}));

bandwidthRouter.patch('/:id/bandwidth/requests/:requestId', admins, requirePermission('dealers', 'manage'), asyncHandler(async (req, res) => {
  const dealerId = idSchema.parse(req.params.id);
  requireDealer(req.user, dealerId);
  const id = idSchema.parse(req.params.requestId);
  const { decision } = z.object({ decision: z.enum(['approved', 'rejected']) }).parse(req.body);
  const request = await prisma.$transaction(async (tx) => {
    const dealer = await lockedDealer(tx, dealerId);
    const current = await tx.dealerBandwidthRequest.findFirst({ where: { id, dealerId } });
    if (!current) throw fail(404, 'Bandwidth request not found');
    if (current.status !== 'pending') throw fail(409, 'This bandwidth request has already been reviewed');
    const month = monthAt();
    const latest = decision === 'approved' ? await tx.dealerBandwidthRequest.findFirst({
      where: { dealerId, status: 'approved' }, orderBy: { effectiveMonth: 'desc' },
    }) : null;
    if (latest?.effectiveMonth > month) throw fail(409, 'A bandwidth change is already approved for next month');
    const effectiveMonth = decision === 'approved' ? (latest ? addMonth(month) : month) : null;
    const next = await tx.dealerBandwidthRequest.update({ where: { id }, data: { status: decision, effectiveMonth, reviewedAt: new Date() } });
    if (decision === 'approved') await createDueBandwidthBills(tx, dealer, month);
    await audit(req, `dealer.bandwidth_${decision}`, 'dealer_bandwidth_request', id, { dealerId, effectiveMonth }, tx);
    return next;
  });
  res.json(request);
}));

bandwidthRouter.put('/:id/bandwidth/access', admins, asyncHandler(async (req, res) => {
  const dealerId = idSchema.parse(req.params.id);
  requireDealer(req.user, dealerId);
  const { email, username, password } = dealerAccessSchema.parse(req.body);
  const passwordHash = await bcrypt.hash(password, 12);
  const staff = await prisma.$transaction(async (tx) => {
    const dealer = await lockedDealer(tx, dealerId);
    const owner = await tx.staffUser.findFirst({ where: { dealerId, role: 'dealer_owner' }, orderBy: { id: 'asc' }, select: { id: true } });
    const select = { id: true, username: true, email: true, role: true };
    const updated = owner
      ? await tx.staffUser.update({ where: { id: owner.id }, data: { email, username, passwordHash,
        refreshTokens: { updateMany: { where: { revokedAt: null }, data: { revokedAt: new Date() } } } }, select })
      : await tx.staffUser.create({ data: { email, username, passwordHash, dealerId, name: dealer.businessName, role: 'dealer_owner', createdBy: req.user.id }, select });
    await audit(req, 'dealer.access_updated', 'dealer', dealerId, { staffId: updated.id }, tx);
    return updated;
  });
  res.json(staff);
}));

bandwidthRouter.get('/:id/bandwidth/payments/:paymentId/receipt', asyncHandler(async (req, res) => {
  const dealerId = idSchema.parse(req.params.id);
  requireDealer(req.user, dealerId);
  const paymentId = idSchema.parse(req.params.paymentId);
  const receipt = await prisma.dealerPaymentReceipt.findFirst({ where: { paymentId, payment: { dealerId } } });
  if (!receipt) throw fail(404, 'Payment receipt not found');
  res.set('Cache-Control', 'private, no-store').type(receipt.mimeType).send(Buffer.from(receipt.image));
}));

const checkPaymentDealer = (req, _res, next) => {
  requireDealer(req.user, idSchema.parse(req.params.id), true);
  next();
};
const parsePayment = json({ limit: '5mb' });
bandwidthRouter.post('/:id/bandwidth/payments', checkPaymentDealer, (req, res, next) => {
  parsePayment(req, res, (error) => {
    if (!error) return next();
    if (error.status === 413) return res.status(413).json({ message: 'Receipt image must be 3 MB or smaller' });
    res.status(400).json({ message: 'Could not read the payment submission' });
  });
}, asyncHandler(async (req, res) => {
  const dealerId = idSchema.parse(req.params.id);
  requireDealer(req.user, dealerId, true);
  const input = z.object({
    billId: idSchema, amount: z.number().positive().max(9_999_999_999).multipleOf(0.01),
    paymentMethod: z.enum(['bank_transfer', 'cash', 'cheque']), transactionRef: z.string().trim().min(1).max(200), receipt: receiptSchema,
  }).parse(req.body);
  const receipt = receiptImage(input.receipt);
  const payment = await prisma.$transaction(async (tx) => {
    await lockedDealer(tx, dealerId);
    const bill = await tx.dealerBandwidthBill.findFirst({ where: { id: input.billId, dealerId } });
    if (!bill) throw fail(404, 'Bandwidth bill not found');
    const balance = bill.amount.minus(bill.paidAmount);
    if (balance.lte(0) || !balance.eq(input.amount)) throw fail(409, 'Pay the full outstanding bill balance');
    const pending = await tx.dealerIspPayment.findFirst({
      where: { bandwidthBillId: bill.id, verificationStatus: 'pending' }, select: { id: true },
    });
    if (pending) throw fail(409, 'A payment is already awaiting verification for this bill');
    if (await tx.dealerIspPayment.findFirst({ where: { dealerId, transactionRef: input.transactionRef, verificationStatus: { not: 'rejected' } }, select: { id: true } })) {
      throw fail(409, 'This payment reference is already in use');
    }
    const row = await tx.dealerIspPayment.create({ data: {
      dealerId, bandwidthBillId: bill.id, amount: input.amount, paymentMethod: input.paymentMethod, transactionRef: input.transactionRef,
      paymentRef: `DIP-${randomUUID()}`, paymentDate: new Date(), forMonth: bill.month,
      ...(receipt ? { receipt: { create: receipt } } : {}),
    } });
    await audit(req, 'dealer.payment_submitted', 'dealer_isp_payment', row.id, { dealerId, billId: bill.id }, tx);
    return row;
  });
  res.status(201).json(payment);
}));

export async function reviewBandwidthPayment(req, payment, decision) {
  requireDealer(req.user, payment.dealerId);
  return prisma.$transaction(async (tx) => {
    await lockedDealer(tx, payment.dealerId);
    const result = await tx.dealerIspPayment.updateMany({
      where: { id: payment.id, verificationStatus: 'pending' },
      data: { verificationStatus: decision.status, rejectionReason: decision.status === 'rejected' ? decision.rejectionReason : null,
        verifiedBy: req.user.id, verifiedAt: new Date() },
    });
    if (!result.count) throw fail(409, 'This payment has already been reviewed');
    if (decision.status === 'verified') {
      const bill = await tx.dealerBandwidthBill.findUniqueOrThrow({ where: { id: payment.bandwidthBillId } });
      const balance = bill.amount.minus(bill.paidAmount);
      if (bill.dealerId !== payment.dealerId || balance.lte(0) || !balance.eq(payment.amount)) {
        throw fail(409, 'Payment must cover the full outstanding bill balance');
      }
      await tx.dealerBandwidthBill.update({ where: { id: bill.id }, data: { paidAmount: { increment: payment.amount } } });
    }
    await audit(req, `dealer.payment_${decision.status}`, 'dealer_isp_payment', payment.id, { dealerId: payment.dealerId }, tx);
    return tx.dealerIspPayment.findUniqueOrThrow({ where: { id: payment.id } });
  });
}
