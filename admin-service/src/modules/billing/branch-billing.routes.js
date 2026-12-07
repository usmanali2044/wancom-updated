import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { allowRoles, scopedBranchIds } from '../../middleware/auth.js';
import { billingHeaders, billingService } from '../../integrations/billing-service.client.js';
import { customerService } from '../../integrations/customer-service.client.js';

export const branchBillingRouter = Router();
branchBillingRouter.use(allowRoles('super_admin', 'admin', 'manager'));

const selection = z.object({
  branchId: z.coerce.number().int().positive().max(2147483647).optional(),
  kind: z.enum(['expiring', 'suspended', 'overdue']).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
}).strict();

const emptyTotals = { subscribers: 0, expiring: 0, suspended: 0, overdue: 0, overduePaisa: 0 };
const dayMs = 86_400_000;

function reportDates() {
  const now = new Date();
  const fields = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const parts = Object.fromEntries(fields.map(({ type, value }) => [type, value]));
  const start = Date.parse(`${parts.year}-${parts.month}-${parts.day}T00:00:00+05:00`);
  const days = Array.from({ length: 7 }, (_, index) => new Date(start + index * dayMs + 5 * 3_600_000).toISOString().slice(0, 10));
  return { days, asOf: now.toISOString(), windowEnd: new Date(start + 7 * dayMs).toISOString() };
}

branchBillingRouter.get('/', asyncHandler(async (req, res) => {
  const { branchId, kind, page } = selection.parse(req.query);
  const manager = req.user.role === 'manager';
  const assigned = scopedBranchIds(req.user);
  if (manager && branchId && !assigned.includes(branchId)) {
    return res.status(403).json({ message: 'Branch outside your assigned scope' });
  }

  const options = await prisma.branch.findMany({
    where: manager ? { id: { in: assigned }, dealerId: req.user.dealerId, city: { in: req.user.cities } } : {},
    select: { id: true, name: true, code: true, city: true, isActive: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  if (manager && !options.length) return res.status(403).json({ message: 'No branch is available in your assigned scope' });
  if (branchId && !options.some((branch) => branch.id === branchId)) {
    return res.status(manager ? 403 : 404).json({ message: 'Branch is unavailable' });
  }

  const branches = branchId ? options.filter((branch) => branch.id === branchId) : options;
  const branchIds = branches.map((branch) => branch.id);
  const { days, asOf, windowEnd } = reportDates();
  const scope = { branchIds, asOf };
  const customerScope = {
    ...scope, windowEnd,
    ...(manager ? { dealerId: req.user.dealerId, cities: req.user.cities } : {}),
  };
  const headers = billingHeaders(req.user, req.headers['x-request-id']);
  res.set('Cache-Control', 'no-store');

  if (kind) {
    if (!branchIds.length) return res.json({ items: [], page, pageSize: 20, total: 0 });
    const { data } = kind === 'overdue'
      ? await billingService.post('/internal/reports/branch-billing', { ...scope, page }, { headers })
      : await customerService.post('/branch-billing', { ...customerScope, kind, page });
    return res.json(data);
  }

  const [subscribers, billing] = branchIds.length ? await Promise.all([
    customerService.post('/branch-billing', customerScope).then(({ data }) => data),
    billingService.post('/internal/reports/branch-billing', scope, { headers }).then(({ data }) => data),
  ]) : [{ branches: [], trend: [] }, []];
  const customerByBranch = new Map(subscribers.branches.map((row) => [row.branchId, row]));
  const billingByBranch = new Map(billing.map((row) => [row.branchId, row]));
  const expiryByDay = new Map(subscribers.trend.map((row) => [row.day, row.count]));
  const totals = { ...emptyTotals };
  const rows = branches.map((branch) => {
    const customer = customerByBranch.get(branch.id);
    const invoices = billingByBranch.get(branch.id);
    const metrics = {
      subscribers: customer?.subscribers ?? 0,
      expiring: customer?.expiring ?? 0,
      suspended: customer?.suspended ?? 0,
      overdue: invoices?.overdue ?? 0,
      overduePaisa: invoices?.overduePaisa ?? 0,
    };
    for (const key of Object.keys(totals)) totals[key] += metrics[key];
    return { ...branch, ...metrics };
  });
  res.json({ options, rows, totals, asOf, trend: days.map((day) => ({ day, count: expiryByDay.get(day) ?? 0 })) });
}));
