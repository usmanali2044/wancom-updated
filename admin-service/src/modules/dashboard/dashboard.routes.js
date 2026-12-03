import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/async-handler.js';
import { prisma } from '../../lib/prisma.js';
import { customerService } from '../../integrations/customer-service.client.js';
import { billingHeaders, billingService } from '../../integrations/billing-service.client.js';
import { allowRoles, requirePermission, scopedCities, scopedDealerIds, scopedBranchIds } from '../../middleware/auth.js';

export const dashboardRouter = Router();
const monthQuery = z.object({
  city: z.string().trim().min(1).max(80),
  month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
});

dashboardRouter.get('/company/monthly-report', allowRoles('super_admin'), asyncHandler(async (req, res) => {
  const { city, month } = monthQuery.parse(req.query);
  const [year, monthNumber] = month.split('-').map(Number);
  const midnight = (offset) => new Date(Date.UTC(year, monthNumber - 1 + offset, 1) - 18_000_000);
  const asOf = new Date();
  const start = midnight(0);
  if (start > asOf) return res.status(400).json({ message: 'Choose the current month or an earlier month.' });
  const close = midnight(1);
  const end = close <= asOf ? close : asOf;
  const priorStart = midnight(-1);
  const priorEnd = close <= asOf ? start : new Date(Math.min(start.getTime(), priorStart.getTime() + (end - start)));
  const branches = await prisma.branch.findMany({ where: { city }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const branchIds = branches.map(({ id }) => id);
  const scope = { city, branchIds, start, end };
  const [{ data: billing }, { data: growth }] = await Promise.all([
    billingService.post('/internal/reports/company-sales/monthly', { ...scope, priorStart, priorEnd, asOf }, { headers: billingHeaders(req.user, req.headers['x-request-id']) }),
    customerService.post('/company-dashboard/monthly', scope),
  ]);
  res.set('Cache-Control', 'no-store').json({ month, partial: end === asOf, asOf, branches, billing, growth });
}));
dashboardRouter.get('/company', allowRoles('super_admin'), asyncHandler(async (req, res) => {
  const [branches, { data: customers }, { data: sales }] = await Promise.all([
    prisma.branch.findMany({ select: { id: true, name: true, city: true, isActive: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    customerService.get('/company-dashboard'),
    billingService.get('/internal/reports/company-sales', { headers: billingHeaders(req.user, req.headers['x-request-id']) }),
  ]);
  res.set('Cache-Control', 'no-store').json({ branches, customers, sales });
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
