import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/async-handler.js';
import { prisma } from '../../lib/prisma.js';
import { customerService } from '../../integrations/customer-service.client.js';
import { billingHeaders, billingService } from '../../integrations/billing-service.client.js';
import { allowRoles, requirePermission, scopedCities, scopedDealerIds, scopedBranchIds } from '../../middleware/auth.js';
import { cityDealerCollections, companyDealerCollections } from './dealer-collections.js';

export const dashboardRouter = Router();
const monthQuery = z.object({
  city: z.string().trim().min(1).max(80),
  month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
});
const branchMonthQuery = monthQuery.pick({ month: true }).strict();
const branchSelect = { id: true, name: true, city: true, isActive: true };

async function assignedManagerBranch(user) {
  const branchIds = scopedBranchIds(user);
  const branch = branchIds.length === 1 ? await prisma.branch.findFirst({
    where: { id: branchIds[0], dealerId: user.dealerId, city: { in: scopedCities(user) }, isActive: true },
    select: branchSelect,
  }) : null;
  if (!branch) throw Object.assign(new Error('No active branch is available in your assigned scope'), { status: 403 });
  return branch;
}

const monthlyReport = asyncHandler(async (req, res) => {
  const branchOnly = req.user.role === 'manager';
  const { city, month } = branchOnly ? branchMonthQuery.parse(req.query) : monthQuery.parse(req.query);
  const [year, monthNumber] = month.split('-').map(Number);
  const midnight = (offset) => new Date(Date.UTC(year, monthNumber - 1 + offset, 1) - 18_000_000);
  const asOf = new Date();
  const start = midnight(0);
  if (start > asOf) return res.status(400).json({ message: 'Choose the current month or an earlier month.' });
  const close = midnight(1);
  const end = close <= asOf ? close : asOf;
  const priorStart = midnight(-1);
  const priorEnd = close <= asOf ? start : new Date(Math.min(start.getTime(), priorStart.getTime() + (end - start)));
  const branches = branchOnly ? [await assignedManagerBranch(req.user)]
    : await prisma.branch.findMany({ where: { city }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const branchIds = branches.map(({ id }) => id);
  const scope = { city: branchOnly ? branches[0].city : city, branchIds, start, end };
  const headers = billingHeaders(req.user, req.headers['x-request-id']);
  const [{ data: billing }, { data: growth }, wholesale] = await Promise.all([
    branchOnly
      ? billingService.post('/internal/reports/branch-sales/monthly', { start, end, priorStart, priorEnd, asOf }, { headers })
      : billingService.post('/internal/reports/company-sales/monthly', { ...scope, priorStart, priorEnd, asOf }, { headers }),
    customerService.post('/company-dashboard/monthly', { ...scope, branchOnly }),
    branchOnly ? null : cityDealerCollections(city, start, end),
  ]);
  res.set('Cache-Control', 'no-store').json({ month, partial: end === asOf, asOf, branches, billing, growth,
    ...(wholesale ? { wholesale } : {}) });
});
dashboardRouter.get('/company/monthly-report', allowRoles('super_admin'), monthlyReport);
dashboardRouter.get('/branch/monthly-report', allowRoles('manager'), monthlyReport);
dashboardRouter.get('/branch', allowRoles('manager'), asyncHandler(async (req, res) => {
  const branch = await assignedManagerBranch(req.user);
  const [{ data: customers }, { data: sales }] = await Promise.all([
    customerService.get(`/company-dashboard/branch/${branch.id}`),
    billingService.get('/internal/reports/branch-sales', { headers: billingHeaders(req.user, req.headers['x-request-id']) }),
  ]);
  res.set('Cache-Control', 'no-store').json({ branch, branches: [branch], customers, sales });
}));
dashboardRouter.get('/company', allowRoles('super_admin'), asyncHandler(async (req, res) => {
  const [branches, { data: customers }, { data: sales }] = await Promise.all([
    prisma.branch.findMany({ select: branchSelect, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    customerService.get('/company-dashboard'),
    billingService.get('/internal/reports/company-sales', { headers: billingHeaders(req.user, req.headers['x-request-id']) }),
  ]);
  const wholesale = await companyDealerCollections(sales);
  res.set('Cache-Control', 'no-store').json({ branches, customers, sales, wholesale });
}));
dashboardRouter.get('/', requirePermission('dashboard', 'read'), asyncHandler(async (req, res) => {
  const cities = scopedCities(req.user);
  const dealerIds = scopedDealerIds(req.user);
  const branchIds = scopedBranchIds(req.user);
  const knownCities = ['Islamabad', 'Karachi', 'Rawalpindi'];
  const requestedCity = typeof req.query.city === 'string' ? req.query.city : '';
  if (requestedCity && !knownCities.includes(requestedCity)) return res.status(400).json({ message: 'City must be Islamabad, Karachi or Rawalpindi' });
  if (requestedCity && cities.length && !cities.includes(requestedCity)) return res.status(403).json({ message: 'That city is outside your scope' });
  const cityScope = requestedCity ? [requestedCity] : cities;
  const range = Number(req.query.days);
  const days = [7, 30, 90].includes(range) ? range : 30;
  const branch = req.user.role === 'manager' ? await prisma.branch.findFirst({
    where: { id: { in: branchIds }, dealerId: req.user.dealerId, city: { in: cityScope } },
    select: { name: true, city: true },
  }) : null;
  if (req.user.role === 'manager' && !branch) return res.status(403).json({ message: 'No branch is available in your assigned scope' });
  const { data } = await customerService.get('/dashboard', { params: { cities: cityScope.join(',') || undefined, dealerIds: dealerIds.length ? dealerIds.join(',') : undefined, branchIds: branchIds.length ? branchIds.join(',') : undefined, days } });
  res.json({ ...data, branch, paymentMode: 'customer_service_status' });
}));
