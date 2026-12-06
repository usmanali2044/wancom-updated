import { Router } from 'express';
import { z } from 'zod';
import { customerService } from '../../integrations/customer-service.client.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { allowRoles, scopedBranchIds } from '../../middleware/auth.js';
import { prisma } from '../../lib/prisma.js';
import { audit } from '../../lib/audit.js';

export const fieldRouter = Router();
const fieldStaff = allowRoles('super_admin', 'admin', 'manager');
const key = z.coerce.number().int().positive();
const branchKey = z.number().int().positive();
const location = z.object({ branchId: branchKey, areaId: branchKey.nullable() });

async function destination(body) {
  const { branchId, areaId } = location.parse(body);
  const branch = await prisma.branch.findFirst({ where: { id: branchId, isActive: true } });
  const area = areaId === null ? null : await prisma.area.findFirst({ where: { id: areaId, branchId, isActive: true } });
  if (!branch || (areaId !== null && !area)) throw Object.assign(new Error('Select an active branch and matching area'), { status: 400 });
  return { branchId, areaId, city: branch.city, dealerId: area?.dealerId ?? branch.dealerId };
}

function fieldHeaders(user) {
  return { 'x-field-role': user.role, 'x-field-branches': scopedBranchIds(user).join(',') };
}

fieldRouter.get('/locations', fieldStaff, asyncHandler(async (req, res) => {
  const branchIds = req.user.role === 'manager' ? scopedBranchIds(req.user) : null;
  res.json(await prisma.branch.findMany({ where: { isActive: true, ...(branchIds ? { id: { in: branchIds } } : {}) },
    orderBy: { name: 'asc' }, select: { id: true, name: true, city: true, dealerId: true,
      areas: { where: { isActive: true }, select: { id: true, name: true, dealerId: true } } } }));
}));

fieldRouter.get('/shifts', fieldStaff, asyncHandler(async (req, res) => {
  res.json((await customerService.get('/field-service/shifts', { headers: fieldHeaders(req.user) })).data);
}));

fieldRouter.patch('/shifts/:id', fieldStaff, asyncHandler(async (req, res) => {
  const id = key.parse(req.params.id);
  const action = req.body?.action;
  const manager = req.user.role === 'manager';
  if (manager ? action === 'assign' : action !== 'assign') {
    return res.status(403).json({ message: manager ? 'Branch assignment requires Admin or Super Admin' : 'Assigned branch managers handle shift requests' });
  }
  let body = req.body;
  if (action === 'assign') {
    const branchId = branchKey.parse(req.body.branchId);
    body = { action, ...await destination({ branchId, areaId: null }) };
  }
  if (action === 'accept') {
    const branchId = branchKey.parse(req.body.branchId);
    if (!scopedBranchIds(req.user).includes(branchId)) return res.status(403).json({ message: 'Branch is outside your assignment' });
    body = { ...req.body, ...await destination(req.body) };
  }
  const { data } = await customerService.patch('/field-service/shifts/' + id, body, { headers: fieldHeaders(req.user) });
  await audit(req, 'field-service.updated', 'shifts', id, { action, branchId: data.destinationBranchId });
  res.json(data);
}));

fieldRouter.get('/notices', fieldStaff, asyncHandler(async (req, res) => {
  res.json((await customerService.get('/field-service/notices', { headers: fieldHeaders(req.user) })).data);
}));

fieldRouter.patch('/notices/:id', fieldStaff, asyncHandler(async (req, res) => {
  const id = key.parse(req.params.id);
  const { data } = await customerService.patch('/field-service/notices/' + id, req.body, { headers: fieldHeaders(req.user) });
  await audit(req, 'field-service.updated', 'notices', id, { action: req.body?.resolve ? 'resolve' : 'edit' });
  res.json(data);
}));

fieldRouter.post('/notices', fieldStaff, asyncHandler(async (req, res) => {
  const input = location.parse(req.body);
  if (req.user.role === 'manager') {
    if (!scopedBranchIds(req.user).includes(input.branchId)) {
      return res.status(403).json({ message: 'Branch is outside your assignment' });
    }
    if (input.areaId === null) return res.status(400).json({ message: 'Choose an area in your branch' });
  }
  const scope = await destination(input);
  const { data } = await customerService.post('/field-service/notices', { ...req.body, ...scope }, { headers: fieldHeaders(req.user) });
  await audit(req, 'field-service.published', 'notices', data.id, { branchId: scope.branchId, areaId: scope.areaId });
  res.status(201).json(data);
}));
