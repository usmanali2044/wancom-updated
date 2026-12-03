import { Router } from 'express';
import { z } from 'zod';
import { branchBillingRouter } from './branch-billing.routes.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { requirePermission, scopedCities, scopedDealerIds, scopedBranchIds } from '../../middleware/auth.js';
import { customerService } from '../../integrations/customer-service.client.js';
import { billingHeaders, billingService } from '../../integrations/billing-service.client.js';

export const billingRouter = Router();

function forwardQuery(query) {
  const params = { ...query };
  return params;
}

billingRouter.use(requirePermission('billing', 'read'));
billingRouter.use('/reports/branches', branchBillingRouter);

billingRouter.get('/dashboard', asyncHandler(async (req, res) => {
  const { data } = await billingService.get('/internal/reports/dashboard', {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
    params: forwardQuery(req.query),
  });
  res.json(data);
}));

billingRouter.get('/invoices', asyncHandler(async (req, res) => {
  const { data } = await billingService.get('/internal/invoices', {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
    params: forwardQuery(req.query),
  });
  res.json(data);
}));

billingRouter.get('/invoices/:id', asyncHandler(async (req, res) => {
  const { data } = await billingService.get(`/internal/invoices/${req.params.id}`, {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
  });
  res.json(data);
}));

billingRouter.get('/customers/:customerId/summary', asyncHandler(async (req, res) => {
  const { data } = await billingService.get(`/internal/invoices/customer/${req.params.customerId}/summary`, {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
  });
  res.json(data);
}));

billingRouter.get('/customers/:customerId/history', asyncHandler(async (req, res) => {
  const { data } = await billingService.get(`/internal/reports/customers/${req.params.customerId}/history`, {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
  });
  res.json(data);
}));

billingRouter.get('/payments', asyncHandler(async (req, res) => {
  const { data } = await billingService.get('/internal/payments', {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
    params: forwardQuery(req.query),
  });
  res.json(data);
}));

billingRouter.get('/reports/payment-status', requirePermission('billing_reports', 'read'), asyncHandler(async (req, res) => {
  const { data } = await billingService.get('/internal/reports/payment-status', {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
    params: forwardQuery(req.query),
  });
  res.json(data);
}));

billingRouter.get('/reports/next-month-bill', requirePermission('billing_reports', 'read'), asyncHandler(async (req, res) => {
  const email = z.string().trim().toLowerCase().email().max(120).safeParse(req.query.email);
  if (!email.success) return res.status(400).json({ message: 'Enter a valid customer email.' });
  const dealerIds = scopedDealerIds(req.user);
  if (req.user.role === 'dealer_owner' && !dealerIds.length) {
    return res.status(403).json({ message: 'No dealer is assigned to your account.' });
  }
  const { data } = await customerService.get('/customers/next-month-bill', {
    params: {
      email: email.data,
      cities: scopedCities(req.user).join(','),
      dealerIds: dealerIds.join(','),
      branchIds: scopedBranchIds(req.user).join(','),
    },
  });
  res.json(data);
}));

billingRouter.get('/notifications', asyncHandler(async (req, res) => {
  const { data } = await billingService.get('/internal/reports/notifications', {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
    params: forwardQuery(req.query),
  });
  res.json(data);
}));

billingRouter.post('/payments/cash', requirePermission('billing', 'collect'), asyncHandler(async (req, res) => {
  const { data } = await billingService.post('/internal/payments/cash', req.body, {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
  });
  res.status(201).json(data);
}));

billingRouter.post('/payments/collection', requirePermission('billing', 'collect'), asyncHandler(async (req, res) => {
  const { data } = await billingService.post('/internal/payments/collection', req.body, { headers: billingHeaders(req.user, req.headers['x-request-id']) });
  res.status(201).json(data);
}));

billingRouter.post('/credits/adjustment', requirePermission('billing', 'manage'), asyncHandler(async (req, res) => {
  const { data } = await billingService.post('/internal/payments/credits/adjustment', req.body, {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
  });
  res.json(data);
}));

billingRouter.post('/jobs/generate-monthly', requirePermission('billing', 'manage'), asyncHandler(async (req, res) => {
  const { data } = await billingService.post('/internal/jobs/generate-monthly', req.body || {}, {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
  });
  res.json(data);
}));

billingRouter.post('/jobs/enforce-status', requirePermission('billing', 'manage'), asyncHandler(async (req, res) => {
  const { data } = await billingService.post('/internal/jobs/enforce-status', req.body || {}, {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
  });
  res.json(data);
}));

billingRouter.post('/jobs/mark-overdue', requirePermission('billing', 'manage'), asyncHandler(async (req, res) => {
  const { data } = await billingService.post('/internal/jobs/mark-overdue', req.body || {}, {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
  });
  res.json(data);
}));

billingRouter.post('/jobs/sync-profiles', requirePermission('billing', 'manage'), asyncHandler(async (req, res) => {
  const { data } = await billingService.post('/internal/jobs/sync-profiles', req.body || {}, {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
  });
  res.json(data);
}));

billingRouter.get('/reports/monthly-summary', requirePermission('billing_reports', 'read'), asyncHandler(async (req, res) => {
  const { data } = await billingService.get('/internal/reports/monthly-summary', { headers: billingHeaders(req.user, req.headers['x-request-id']), params: forwardQuery(req.query) });
  res.json(data);
}));
