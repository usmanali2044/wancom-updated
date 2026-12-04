import { Router } from 'express';
import { asyncHandler } from '../../lib/async-handler.js';
import { audit } from '../../lib/audit.js';
import { customerService } from '../../integrations/customer-service.client.js';
import { requirePermission, scopedCities, scopedDealerIds, scopedBranchIds } from '../../middleware/auth.js';

export const packageEngineRouter = Router();
const configurationRoles = requirePermission('packages', 'manage');

packageEngineRouter.get('/packages', requirePermission('packages', 'read'), asyncHandler(async (req, res) => res.json((await customerService.get('/packages', { params: { includeInactive: true } })).data)));
packageEngineRouter.post('/packages', configurationRoles, asyncHandler(async (req, res) => {
  const response = await customerService.post('/packages', req.body);
  await audit(req, 'package.created', 'package', response.data.id, req.body); res.status(201).json(response.data);
}));
packageEngineRouter.patch('/packages/:id', configurationRoles, asyncHandler(async (req, res) => {
  const response = await customerService.patch(`/packages/${req.params.id}`, req.body);
  await audit(req, 'package.updated', 'package', req.params.id, req.body); res.json(response.data);
}));
packageEngineRouter.delete('/packages/:id', configurationRoles, asyncHandler(async (req, res) => {
  const { data } = await customerService.delete(`/packages/${req.params.id}`);
  if (data.changed) await audit(req, 'package.retired', 'package', req.params.id, { queued: data.queued, skipped: data.skipped });
  res.json(data);
}));

packageEngineRouter.get('/addons', requirePermission('packages', 'read'), asyncHandler(async (req, res) => res.json((await customerService.get('/addon-types', { params: { includeInactive: true } })).data)));
packageEngineRouter.post('/addons', configurationRoles, asyncHandler(async (req, res) => {
  const response = await customerService.post('/addon-types', req.body);
  await audit(req, 'addon.created', 'addon', response.data.code, req.body); res.status(201).json(response.data);
}));
packageEngineRouter.patch('/addons/:code', configurationRoles, asyncHandler(async (req, res) => {
  const response = await customerService.patch(`/addon-types/${req.params.code}`, req.body);
  await audit(req, 'addon.updated', 'addon', req.params.code, req.body); res.json(response.data);
}));
packageEngineRouter.delete('/addons/:code', configurationRoles, asyncHandler(async (req, res) => {
  const { code } = req.params;
  const { data } = await customerService.delete(`/addon-types/${encodeURIComponent(code)}`);
  if (data.deleted) await audit(req, 'addon.deleted', 'addon', code);
  res.json(data);
}));

packageEngineRouter.get('/discounts', requirePermission('packages', 'read'), asyncHandler(async (req, res) => res.json((await customerService.get('/discounts')).data)));
packageEngineRouter.post('/discounts', configurationRoles, asyncHandler(async (req, res) => {
  const response = await customerService.post('/discounts', req.body);
  await audit(req, 'discount.created', 'discount', response.data.id, req.body); res.status(201).json(response.data);
}));
packageEngineRouter.patch('/discounts/:id', configurationRoles, asyncHandler(async (req, res) => {
  const response = await customerService.patch(`/discounts/${req.params.id}`, req.body);
  await audit(req, 'discount.updated', 'discount', req.params.id, req.body); res.json(response.data);
}));
packageEngineRouter.delete('/discounts/:id', configurationRoles, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { data } = await customerService.delete(`/discounts/${encodeURIComponent(id)}`);
  if (data.deleted) await audit(req, 'discount.deleted', 'discount', id);
  res.json(data);
}));

packageEngineRouter.get('/requests', requirePermission('service_requests', 'read'), asyncHandler(async (req, res) => {
  const cities = scopedCities(req.user);
  const dealerIds = scopedDealerIds(req.user);
  const branchIds = scopedBranchIds(req.user);
  res.json((await customerService.get('/service-requests', { params: { ...req.query, cities: cities.join(',') || undefined, dealerIds: dealerIds.length ? dealerIds.join(',') : undefined, branchIds: branchIds.length ? branchIds.join(',') : undefined } })).data);
}));
packageEngineRouter.patch('/requests/:id', requirePermission('service_requests', 'update'), asyncHandler(async (req, res) => {
  const cities = scopedCities(req.user);
  const dealerIds = scopedDealerIds(req.user);
  const branchIds = scopedBranchIds(req.user);
  const requests = (await customerService.get('/service-requests', { params: { cities: cities.join(',') || undefined, dealerIds: dealerIds.length ? dealerIds.join(',') : undefined, branchIds: branchIds.length ? branchIds.join(',') : undefined } })).data;
  if (!requests.some((item) => item.id === Number(req.params.id))) return res.status(403).json({ message: 'Request is outside your assigned locations' });
  if (req.user.role === 'manager' && req.body.discountId) return res.status(403).json({ message: 'Only Admin or Super Admin can apply discounts' });
  const response = await customerService.patch(`/service-requests/${req.params.id}`, { ...req.body, actorId: req.user.id, actorRole: req.user.role });
  await audit(req, `service_request.${req.body.status}`, 'service_request', req.params.id, { packageId: req.body.packageId, discountId: req.body.discountId });
  res.json(response.data);
}));
