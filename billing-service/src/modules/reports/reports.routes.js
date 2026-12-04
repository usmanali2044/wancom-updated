import { Router } from 'express';
import { z } from 'zod';
import { branchBillingRouter } from './branch-billing.routes.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { applyRoleMasking } from '../../lib/masking.js';
import { httpError } from '../../middleware/error-handler.js';
import { customerHistory, dashboardSummary, monthlySummary, paymentStatusReport } from './reports.service.js';
import { prisma } from '../../db/prisma.js';
import { cityMonthlyBilling, companySales } from './company-sales.js';

export const reportsRouter = Router();
reportsRouter.use('/branch-billing', branchBillingRouter);

reportsRouter.get('/company-sales', asyncHandler(async (req, res) => {
  if (req.actor?.actorRole !== 'super_admin') throw httpError(403, 'Super Admin access required');
  res.json(await companySales());
}));

function assignedReportBranch(actor) {
  const [branch] = actor?.actorBranchIds ?? [];
  if (actor?.actorRole !== 'manager' || actor.actorBranchIds.length !== 1 || !Number.isSafeInteger(branch) || branch < 1) {
    throw httpError(403, 'An assigned manager branch is required');
  }
  return branch;
}

const reportDates = {
  start: z.coerce.date(), end: z.coerce.date(), priorStart: z.coerce.date(), priorEnd: z.coerce.date(), asOf: z.coerce.date(),
};

reportsRouter.get('/branch-sales', asyncHandler(async (req, res) => {
  res.json(await companySales(new Date(), assignedReportBranch(req.actor)));
}));

reportsRouter.post('/branch-sales/monthly', asyncHandler(async (req, res) => {
  const branchId = assignedReportBranch(req.actor);
  const report = z.object(reportDates).strict().parse(req.body);
  res.json(await cityMonthlyBilling({ ...report, branchIds: [branchId], branchOnly: true }));
}));

reportsRouter.post('/company-sales/monthly', asyncHandler(async (req, res) => {
  if (req.actor?.actorRole !== 'super_admin') throw httpError(403, 'Super Admin access required');
  const report = z.object({
    city: z.string().min(1).max(80), branchIds: z.array(z.number().int().positive()),
    ...reportDates,
  }).parse(req.body);
  res.json(await cityMonthlyBilling(report));
}));

function scopedCities(actor) {
  if (actor?.actorRole === 'manager') return actor.actorCities || [];
  return null;
}
function scopedBranches(actor) { return actor?.actorRole === 'manager' ? (actor.actorBranchIds || []) : null; }
const dealerRoles = ['dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'];
function scopedDealers(actor) {
  if (dealerRoles.includes(actor?.actorRole)) return actor.actorDealerId ? [actor.actorDealerId] : [];
  return actor?.actorDealerIds?.length ? actor.actorDealerIds : null;
}

reportsRouter.get('/dashboard', asyncHandler(async (req, res) => {
  const cities = scopedCities(req.actor);
  const dealers = scopedDealers(req.actor);
  const branches = scopedBranches(req.actor);
  if ((cities && !cities.length) || (dealers && !dealers.length) || (branches && !branches.length)) {
    return res.json({
      totalIssuedThisMonth: 0,
      totalCollected: 0,
      outstandingAmount: 0,
      overdueAmount: 0,
      counts: { paidCustomers: 0, partialCustomers: 0, overdueCustomers: 0 },
      collectionsByCity: {},
      paymentMethodBreakdown: {},
      recentTransactions: [],
      upcomingDue: [],
    });
  }
  const summary = await dashboardSummary({ cities: cities || undefined, dealerIds: dealers || undefined, branchIds: branches || undefined });
  res.json(applyRoleMasking(summary, req.actor?.actorRole));
}));

reportsRouter.get('/payment-status', asyncHandler(async (req, res) => {
  if (req.actor?.actorRole === 'manager') {
    throw httpError(403, 'Managers cannot access staff-wide payment reports');
  }
  const dealers = scopedDealers(req.actor);
  const report = await paymentStatusReport({
    ...req.query,
    cities: req.query.city ? [req.query.city] : undefined,
    dealerIds: dealers || undefined,
  });
  res.json(report);
}));

reportsRouter.get('/monthly-summary', asyncHandler(async (req, res) => {
  const dealers = scopedDealers(req.actor);
  const requestedDealer = req.query.dealerId ? Number(req.query.dealerId) : null;
  if (dealers && requestedDealer && !dealers.includes(requestedDealer)) throw httpError(403, 'Dealer outside assigned scope');
  const dealerId = requestedDealer || (dealers?.length === 1 ? dealers[0] : null);
  res.json(await monthlySummary(req.query.period, dealerId));
}));

reportsRouter.get('/customers/:customerId/history', asyncHandler(async (req, res) => {
  const profile = await prisma.billingProfile.findUnique({ where: { customerId: Number(req.params.customerId) } });
  const cities = scopedCities(req.actor);
  if (cities && profile?.city && !cities.includes(profile.city)) {
    throw httpError(403, 'Customer outside assigned cities');
  }
  const dealers = scopedDealers(req.actor);
  if (dealers && (!profile?.dealerId || !dealers.includes(profile.dealerId))) throw httpError(403, 'Customer outside assigned dealer');
  const branches = scopedBranches(req.actor);
  if (branches && (!profile?.branchId || !branches.includes(profile.branchId))) throw httpError(403, 'Customer outside assigned branch');
  const history = await customerHistory(req.params.customerId);
  res.json(applyRoleMasking(history, req.actor?.actorRole));
}));

reportsRouter.get('/notifications', asyncHandler(async (req, res) => {
  const cities = scopedCities(req.actor);
  const dealers = scopedDealers(req.actor);
  const branches = scopedBranches(req.actor);
  const where = {};
  if (req.query.customerId) where.customerId = Number(req.query.customerId);
  if (cities?.length || dealers?.length || branches?.length) {
    const profiles = await prisma.billingProfile.findMany({
      where: { ...(cities?.length ? { city: { in: cities } } : {}), ...(dealers?.length ? { dealerId: { in: dealers } } : {}), ...(branches?.length ? { branchId: { in: branches } } : {}) },
      select: { customerId: true },
    });
    where.customerId = { in: profiles.map((p) => p.customerId) };
  }
  const items = await prisma.notificationLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: Math.min(Number(req.query.limit) || 50, 200),
  });
  res.json({ items: items.map((item) => applyRoleMasking(item, req.actor?.actorRole)) });
}));
