import { Router } from 'express';
import { asyncHandler } from '../../lib/async-handler.js';
import { audit } from '../../lib/audit.js';
import { prisma } from '../../lib/prisma.js';
import { customerService } from '../../integrations/customer-service.client.js';
import { requirePermission, scopedCities, scopedDealerIds, scopedBranchIds } from '../../middleware/auth.js';
import { isWancomOperator, resolveWancomAssignment, wancomOnboardingOptions, wancomCustomerAssignment } from './wancom-onboarding.js';

export const customerRouter = Router();
const allowedCity = (user, city) => user.role !== 'manager' || user.cities.includes(city);

async function fetchScoped(req, id) {
  const { data } = await customerService.get(`/customers/${id}`);
  if (isWancomOperator(req.user) && data.dealerId != null) throw Object.assign(new Error('Dealer-managed customers are handled in the dealer portal'), { status: 403 });
  if (!allowedCity(req.user, data.city)) { const error = new Error('Customer is outside your assigned locations'); error.status = 403; throw error; }
  const branchIds = scopedBranchIds(req.user);
  if (req.user.role === 'manager' && (!branchIds.length || !branchIds.includes(Number(data.branchId)))) { const error = new Error('Customer is outside your assigned branch'); error.status = 403; throw error; }
  const dealerIds = scopedDealerIds(req.user);
  if (['dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'].includes(req.user.role) && (!dealerIds.length || !dealerIds.includes(data.dealerId))) {
    const error = new Error('Customer is outside your assigned dealer'); error.status = 403; throw error;
  }
  return data;
}

async function resolveManagerAssignment(body) {
  if (!body.managerId) return body;
  const managerId = Number(body.managerId);
  const manager = await prisma.staffUser.findFirst({
    where: { id: managerId, role: 'manager', status: 'active' },
    include: { locations: { include: { location: true } }, dealer: true },
  });
  if (!manager) {
    const error = new Error('Selected manager is invalid or inactive');
    error.status = 400;
    throw error;
  }
  const branchId = Number((Array.isArray(manager.allowedBranchIds) && manager.allowedBranchIds[0]) || 0);
  if (!manager.dealerId || !branchId) {
    const error = new Error('Selected manager has incomplete dealer/branch scope');
    error.status = 400;
    throw error;
  }
  const city = manager.locations.find((row) => row.location?.isActive)?.location?.city
    || manager.dealer?.city
    || body.city;
  if (!city) {
    const error = new Error('Selected manager has no city location');
    error.status = 400;
    throw error;
  }

  const areaId = body.areaId ? Number(body.areaId) : null;
  if (!areaId) {
    const error = new Error('Area is required under the selected manager');
    error.status = 400;
    throw error;
  }
  const area = await prisma.area.findFirst({
    where: { id: areaId, dealerId: manager.dealerId, branchId },
  });
  if (!area) {
    const error = new Error('Selected area is outside the manager branch/dealer scope');
    error.status = 400;
    throw error;
  }

  return {
    ...body,
    managerId,
    managerName: manager.name,
    managerUsername: manager.username,
    city,
    dealerId: manager.dealerId,
    branchId,
    areaId: area.id,
  };
}

customerRouter.get('/', requirePermission('customers', 'read'), asyncHandler(async (req, res) => {
  const cities = scopedCities(req.user);
  const dealerIds = scopedDealerIds(req.user);
  const branchIds = scopedBranchIds(req.user);
  const params = { ...req.query, ownership: isWancomOperator(req.user) ? 'wancom' : undefined, cities: cities.length ? cities.join(',') : req.query.cities, dealerIds: dealerIds.length ? dealerIds.join(',') : undefined, branchIds: branchIds.length ? branchIds.join(',') : undefined };
  res.json((await customerService.get('/customers', { params })).data);
}));

customerRouter.get('/packages', requirePermission('customers', 'read'), asyncHandler(async (req, res) => res.json((await customerService.get('/packages')).data)));

/** Packages + managers + dealer/area tree for the New Customer form. */
customerRouter.get('/onboarding-options', requirePermission('customers', 'create'), asyncHandler(async (req, res) => {
  if (isWancomOperator(req.user)) {
    const { data } = await customerService.get('/packages');
    return res.json(await wancomOnboardingOptions(prisma, data || []));
  }
  const [packagesRes, managers, dealers] = await Promise.all([
    customerService.get('/packages'),
    prisma.staffUser.findMany({
      where: { role: 'manager', status: 'active' },
      select: {
        id: true, username: true, name: true, email: true, dealerId: true, allowedBranchIds: true,
        dealer: { select: { id: true, code: true, businessName: true, city: true } },
        locations: { include: { location: true } },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.dealer.findMany({
      where: { status: { not: 'disabled' } },
      include: { branches: true, areas: true },
      orderBy: { city: 'asc' },
    }),
  ]);

  const dealerIds = scopedDealerIds(req.user);
  const scopedDealers = dealerIds.length ? dealers.filter((d) => dealerIds.includes(d.id)) : dealers;
  const scopedManagers = dealerIds.length ? managers.filter((m) => dealerIds.includes(m.dealerId)) : managers;

  res.json({
    packages: (packagesRes.data || []).map((pkg) => ({
      ...pkg,
      downloadMbps: Math.round(Number(pkg.downloadKbps || 0) / 1024),
      uploadMbps: Math.round(Number(pkg.uploadKbps || 0) / 1024),
      label: `${Math.round(Number(pkg.downloadKbps || 0) / 1024)} Mbps · ${pkg.name} · Rs ${pkg.pricePkr}/mo`,
    })),
    managers: scopedManagers.map((manager) => {
      const branchId = Number((Array.isArray(manager.allowedBranchIds) && manager.allowedBranchIds[0]) || 0);
      const dealer = scopedDealers.find((d) => d.id === manager.dealerId) || null;
      const branch = dealer?.branches?.find((b) => b.id === branchId) || null;
      const areas = (dealer?.areas || []).filter((a) => a.branchId === branchId);
      const city = manager.locations.find((row) => row.location?.isActive)?.location?.city || dealer?.city || null;
      return {
        id: manager.id,
        username: manager.username,
        name: manager.name,
        email: manager.email,
        city,
        dealerId: manager.dealerId,
        branchId,
        dealerName: dealer?.businessName || manager.dealer?.businessName || null,
        branchName: branch?.name || null,
        areas: areas.map((a) => ({ id: a.id, name: a.name, city: a.city, branchId: a.branchId })),
        label: `${manager.name} · ${city || 'No city'} · ${dealer?.businessName || 'No dealer'}`,
      };
    }),
    dealers: scopedDealers.map((dealer) => ({
      id: dealer.id,
      code: dealer.code,
      businessName: dealer.businessName,
      city: dealer.city,
      branches: dealer.branches,
      areas: dealer.areas,
    })),
  });
}));

customerRouter.get('/:id', requirePermission('customers', 'read'), asyncHandler(async (req, res) => {
  const customer = await fetchScoped(req, req.params.id);
  res.json(customer.dealerId == null ? { ...customer, assignment: await wancomCustomerAssignment(customer, prisma) } : customer);
}));

customerRouter.post('/', requirePermission('customers', 'create'), asyncHandler(async (req, res) => {
  const dealerIds = scopedDealerIds(req.user);
  if (['dealer_owner', 'dealer_admin'].includes(req.user.role) && (!dealerIds.length || (req.body.dealerId && !dealerIds.includes(Number(req.body.dealerId))))) {
    req.body.dealerId = dealerIds[0];
  }

  // Admin/super_admin must pick a manager so the customer lands in that manager's area.
  if (['super_admin', 'admin'].includes(req.user.role)) {
    if (!req.body.managerId) {
      const error = new Error('Manager assignment is required');
      error.status = 400;
      throw error;
    }
    if (!req.body.packageId) {
      const error = new Error('Mbps package is required');
      error.status = 400;
      throw error;
    }
  }

  const body = isWancomOperator(req.user) ? await resolveWancomAssignment(req.body, prisma) : await resolveManagerAssignment(req.body);
  if (dealerIds.length && body.dealerId && !dealerIds.includes(Number(body.dealerId))) {
    const error = new Error('Selected dealer is outside your scope');
    error.status = 403;
    throw error;
  }

  if (isWancomOperator(req.user)) {
    if (!allowedCity(req.user, body.city) || req.user.role === 'manager' && !scopedBranchIds(req.user).includes(body.branchId)) {
      return res.status(403).json({ message: 'Selected area is outside your assigned branch' });
    }
    const { managerId, submissionKey, fullName, email, phone, cnic, address, packageId,
      latitude, longitude, city, dealerId, branchId, areaId, areaName } = body;
    const application = { submissionKey, fullName, email, phone, cnic, address, packageId,
      latitude, longitude, city, dealerId, branchId, areaId, areaName };
    const { data } = await customerService.post('/connections/submit', application, { timeout: 45000 });
    if (data.receiptSent !== null) {
      await audit(req, 'connection.submitted', 'connection', data.reference, { managerId, areaId: body.areaId });
    }
    return res.status(201).json(data);
  }

  const response = await customerService.post('/customers', { ...body, actorId: req.user.id });
  await audit(req, 'customer.created', 'customer', response.data.id, {
    city: response.data.city,
    managerId: body.managerId || null,
    managerName: body.managerName || null,
    packageId: body.packageId,
    areaId: body.areaId,
  });
  res.status(201).json({
    ...response.data,
    assignedManager: body.managerId
      ? { id: body.managerId, name: body.managerName, username: body.managerUsername }
      : null,
  });
}));

customerRouter.patch('/:id', requirePermission('customers', 'update'), asyncHandler(async (req, res) => {
  if (isWancomOperator(req.user) && req.body.dealerId != null) return res.status(400).json({ message: 'WANCOM customers cannot be moved into a dealer account from this portal' });
  await fetchScoped(req, req.params.id); const response = await customerService.patch(`/customers/${req.params.id}`, { ...req.body, actorId: req.user.id }); const { cnic, ...detail } = req.body; await audit(req, 'customer.updated', 'customer', req.params.id, { ...detail, ...(cnic !== undefined ? { cnicChanged: true } : {}) }); res.json(response.data);
}));
customerRouter.patch('/:id/status', requirePermission('customers', 'status'), asyncHandler(async (req, res) => {
  await fetchScoped(req, req.params.id);
  const response = await customerService.patch(`/customers/${req.params.id}/status`, { ...req.body, actorId: req.user.id });
  await audit(req, 'customer.status_changed', 'customer', req.params.id, { status: req.body.status, reason: req.body.reason });
  res.json(response.data);
}));
customerRouter.patch('/:id/network', requirePermission('noc', 'manage'), asyncHandler(async (req, res) => {
  await fetchScoped(req, req.params.id);
  const { data } = await customerService.patch(`/customers/${req.params.id}/network`, req.body);
  await audit(req, 'customer.network_provisioned', 'customer', req.params.id, { staticIp: data.staticIp, mac: data.mac });
  res.json(data);
}));
customerRouter.delete('/:id', requirePermission('customers', 'delete'), asyncHandler(async (req, res) => {
  await fetchScoped(req, req.params.id); const response = await customerService.delete(`/customers/${req.params.id}`); await audit(req, 'customer.deleted', 'customer', req.params.id); res.json(response.data);
}));
