import { randomBytes } from 'node:crypto';
import { decryptDealerCnic, encryptDealerCnic } from '../../lib/dealer-cnic.js';
import { Router } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { optionalPhoneNumber, phoneNumber } from '../../lib/phone.js';
import { sendDealerWelcome } from '../../mail/manager-welcome.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { audit } from '../../lib/audit.js';
import { prisma } from '../../lib/prisma.js';
import { allowRoles, requirePermission, scopedDealerIds } from '../../middleware/auth.js';
import { bandwidthRouter, bandwidthSummaries, dealerAccessSchema, reviewBandwidthPayment } from './bandwidth.routes.js';

export const dealerRouter = Router();
dealerRouter.use(bandwidthRouter);
const cities = ['Islamabad', 'Karachi', 'Rawalpindi'];
const dealerRoles = ['dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'];
const dealerInclude = { parent: { select: { id: true, code: true, businessName: true } }, branches: true, areas: true, paymentPolicy: true, _count: { select: { staff: true, subDealers: true, ispPayments: true } } };
const dealerRecord = (row) => ({ ...row, cnic: decryptDealerCnic(row.cnic) });
const dealerCnic = z.string().trim().regex(/^(?:\d{13}|\d{5}-\d{7}-\d)$/, 'Enter a 13-digit CNIC')
  .transform((value) => value.replace(/^(\d{5})-?(\d{7})-?(\d)$/, '$1-$2-$3'));
const schema = z.object({
  code: z.string().trim().min(3).max(30).optional(), businessName: z.string().min(2).max(200), ownerName: z.string().min(2).max(200), phone: phoneNumber,
  whatsapp: optionalPhoneNumber, email: z.string().email().optional().nullable(), cnic: dealerCnic.optional().nullable(), address: z.string().optional().nullable(), city: z.enum(cities),
  parentDealerId: z.number().int().positive().optional().nullable(), commissionType: z.enum(['percentage', 'flat']).default('percentage'), commissionValue: z.coerce.number().min(0),
  creditLimit: z.coerce.number().min(0).default(0), dueDateDay: z.coerce.number().int().min(1).max(28).default(10), status: z.enum(['active', 'warning', 'hold', 'suspended', 'disabled']).default('active'),
});

function dealerWhere(user) {
  if (dealerRoles.includes(user.role)) return { id: user.dealerId || -1 };
  const ids = scopedDealerIds(user);
  return ids.length ? { id: { in: ids } } : {};
}

dealerRouter.get('/', requirePermission('dealers', 'read'), asyncHandler(async (req, res) => {
  const rows = await prisma.dealer.findMany({ where: dealerWhere(req.user), include: dealerInclude, orderBy: { createdAt: 'desc' } });
  const billing = await bandwidthSummaries(prisma, rows.map(({ id }) => id));
  res.json(rows.map((row) => ({ ...dealerRecord(row), bandwidth: billing.get(row.id) })));
}));

dealerRouter.get('/:id', requirePermission('dealers', 'read'), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const allowed = dealerWhere(req.user);
  const row = await prisma.dealer.findFirst({ where: { AND: [{ id }, allowed] }, include: { ...dealerInclude, staff: { select: { id: true, name: true, email: true, role: true, status: true } }, ispPayments: { orderBy: { createdAt: 'desc' }, take: 30 }, commissions: { orderBy: { createdAt: 'desc' }, take: 30 }, walletTransactions: { orderBy: { createdAt: 'desc' }, take: 30 } } });
  if (!row) return res.status(404).json({ message: 'Dealer not found or outside your scope' });
  res.json(dealerRecord(row));
}));

dealerRouter.post('/', requirePermission('dealers', 'manage'), asyncHandler(async (req, res) => {
  const { access, ...body } = schema.extend({ access: dealerAccessSchema.optional() }).parse(req.body);
  const login = access ? { email: access.email, username: access.username, name: body.ownerName,
    passwordHash: await bcrypt.hash(access.password, 12), role: 'dealer_owner', createdBy: req.user.id } : null;
  const row = await prisma.$transaction(async (tx) => {
    const dealer = await tx.dealer.create({ data: { ...body, cnic: encryptDealerCnic(body.cnic), code: body.code?.toUpperCase() ?? 'DLR-' + randomBytes(12).toString('hex').toUpperCase(),
      isSubDealer: Boolean(body.parentDealerId), ...(login ? { staff: { create: login } } : {}),
      paymentPolicy: { create: { monthlyDueAmount: 0, dueDateDay: body.dueDateDay, creditLimit: body.creditLimit } },
    }, include: dealerInclude });
    await audit(req, 'dealer.created', 'dealer', dealer.id, { code: dealer.code, city: dealer.city }, tx);
    return dealer;
  });
  const welcomeEmail = access
    ? await sendDealerWelcome({ role: 'dealer_owner', status: 'active', name: row.ownerName,
      username: access.username, email: access.email, businessName: row.businessName }, access.password, req.log)
    : { status: 'not_applicable' };
  res.status(201).json({ ...dealerRecord(row), welcomeEmail });
}));

dealerRouter.patch('/:id', requirePermission('dealers', 'manage'), asyncHandler(async (req, res) => {
  const body = schema.partial().parse(req.body);
  const row = await prisma.dealer.update({ where: { id: Number(req.params.id) }, data: { ...body, cnic: encryptDealerCnic(body.cnic), code: body.code?.toUpperCase(), ...(body.parentDealerId !== undefined ? { isSubDealer: Boolean(body.parentDealerId) } : {}) }, include: dealerInclude });
  await audit(req, 'dealer.updated', 'dealer', row.id, { status: row.status });
  res.json(dealerRecord(row));
}));

dealerRouter.post('/:id/branches', requirePermission('dealers', 'manage'), asyncHandler(async (req, res) => {
  const body = z.object({ code: z.string().min(2).max(20), name: z.string().min(2).max(100), city: z.enum(cities), address: z.string().optional(), phone: optionalPhoneNumber }).parse(req.body);
  const row = await prisma.branch.create({ data: { ...body, code: body.code.toUpperCase(), dealerId: Number(req.params.id) } });
  await audit(req, 'dealer.branch_created', 'branch', row.id, { dealerId: Number(req.params.id) });
  res.status(201).json(row);
}));

dealerRouter.post('/:id/areas', requirePermission('dealers', 'manage'), asyncHandler(async (req, res) => {
  const body = z.object({ name: z.string().min(2).max(100), city: z.enum(cities), district: z.string().max(100).optional(), branchId: z.number().int().positive().optional().nullable() }).parse(req.body);
  const row = await prisma.area.create({ data: { ...body, dealerId: Number(req.params.id) } });
  await audit(req, 'dealer.area_created', 'area', row.id, { dealerId: Number(req.params.id) });
  res.status(201).json(row);
}));

dealerRouter.patch('/:id/areas/:areaId/coverage', allowRoles('admin', 'super_admin'), requirePermission('dealers', 'manage'), asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const areaId = z.coerce.number().int().positive().parse(req.params.areaId);
  const body = z.object({
    branchId: z.number().int().positive(),
    coverageLatitude: z.number().min(-90).max(90),
    coverageLongitude: z.number().min(-180).max(180),
    coverageRadiusMeters: z.number().int().min(50).max(20000),
    isActive: z.boolean(),
  }).parse(req.body);
  const row = await prisma.$transaction(async (tx) => {
    const area = await tx.area.findFirst({ where: { id: areaId, dealerId: id } });
    if (!area) return null;
    const branch = await tx.branch.findFirst({ where: { id: body.branchId, dealerId: id, city: area.city ?? '', isActive: true } });
    if (!branch) throw Object.assign(new Error('Select an active branch in the same city and dealer'), { status: 400 });
    return tx.area.update({ where: { id: area.id }, data: body });
  });
  if (!row) return res.status(404).json({ message: 'Coverage area not found' });
  await audit(req, 'dealer.coverage_updated', 'area', row.id, { dealerId: id, branchId: row.branchId, isActive: row.isActive });
  res.json(row);
}));

dealerRouter.get('/:id/isp-payments', requirePermission('dealers', 'read'), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  if (dealerRoles.includes(req.user.role) && req.user.dealerId !== id) return res.status(403).json({ message: 'Dealer outside your scope' });
  res.json(await prisma.dealerIspPayment.findMany({ where: { dealerId: id }, orderBy: { createdAt: 'desc' } }));
}));

dealerRouter.post('/:id/isp-payments', requirePermission('dealers', 'read'), (_req, res) => {
  res.status(409).json({ message: 'Payment must be submitted against a bandwidth bill in the Dealer Portal' });
});

dealerRouter.patch('/isp-payments/:paymentId/verify', requirePermission('dealers', 'verify_payment'), asyncHandler(async (req, res) => {
  const body = z.object({ status: z.enum(['verified', 'rejected']), rejectionReason: z.string().optional() }).parse(req.body);
  const payment = await prisma.dealerIspPayment.findUnique({ where: { id: Number(req.params.paymentId) } });
  if (!payment) return res.status(404).json({ message: 'Dealer payment not found' });
  if (!await prisma.dealer.findFirst({ where: { AND: [{ id: payment.dealerId }, dealerWhere(req.user)] }, select: { id: true } })) {
    return res.status(403).json({ message: 'Dealer outside your scope' });
  }
  if (payment.bandwidthBillId) return res.json(await reviewBandwidthPayment(req, payment, body));
  if (payment.verificationStatus !== 'pending') return res.status(400).json({ message: 'This dealer payment has already been processed' });
  const row = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM dealers WHERE id = ${payment.dealerId} FOR UPDATE`;
    const changed = await tx.dealerIspPayment.updateMany({
      where: { id: payment.id, verificationStatus: 'pending' },
      data: { verificationStatus: body.status, rejectionReason: body.status === 'rejected' ? body.rejectionReason : null, verifiedBy: req.user.id, verifiedAt: new Date() },
    });
    if (!changed.count) throw Object.assign(new Error('This dealer payment has already been processed'), { status: 409 });
    if (body.status === 'verified') {
      const dealer = await tx.dealer.findUniqueOrThrow({ where: { id: payment.dealerId } });
      if (dealer.outstandingDues.lte(0) || !dealer.outstandingDues.eq(payment.amount)) {
        throw Object.assign(new Error('Payment must cover the full outstanding dealer balance'), { status: 409 });
      }
      const before = Number(dealer.walletBalance);
      const after = before + Number(payment.amount);
      await tx.dealer.update({ where: { id: dealer.id }, data: { walletBalance: after, outstandingDues: Math.max(0, Number(dealer.outstandingDues) - Number(payment.amount)), lastPaymentDate: payment.paymentDate, lastPaymentAmount: payment.amount, status: 'active', statusReason: null } });
      await tx.dealerWalletTransaction.create({ data: { dealerId: dealer.id, type: 'isp_payment', amount: payment.amount, balanceBefore: before, balanceAfter: after, referenceType: 'dealer_isp_payment', referenceId: String(payment.id), description: `Verified ISP payment ${payment.paymentRef}` } });
    }
    return tx.dealerIspPayment.findUniqueOrThrow({ where: { id: payment.id } });
  });
  await audit(req, `dealer.payment_${body.status}`, 'dealer_isp_payment', row.id, { dealerId: payment.dealerId });
  res.json(row);
}));
