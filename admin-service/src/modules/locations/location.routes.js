import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { searchLocations } from './location-search.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { audit } from '../../lib/audit.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';

export const locationRouter = Router();
const read = requirePermission('locations', 'read');
const manage = requirePermission('locations', 'manage');
const city = z.enum(['Islamabad', 'Karachi', 'Rawalpindi']);
const id = z.coerce.number().int().positive();
const locationInput = z.object({ code: z.string().trim().min(2).max(10), name: z.string().trim().min(2).max(80), city });
const coverageInput = z.object({
  name: z.string().trim().min(2).max(100),
  coverageLatitude: z.number().min(-90).max(90),
  coverageLongitude: z.number().min(-180).max(180),
  coverageRadiusMeters: z.number().int().min(50).max(20000),
  isActive: z.boolean(),
});

locationRouter.get('/search', manage, rateLimit({ windowMs: 60_000, limit: 30,
  message: { message: 'Too many location searches. Please try again shortly.' } }), asyncHandler(async (req, res) => {
  const input = z.object({ q: z.string().trim().min(3).max(160), city }).parse(req.query);
  res.json({ results: await searchLocations(input.q, input.city) });
}));

locationRouter.get('/', read, asyncHandler(async (_req, res) => {
  res.json(await prisma.location.findMany({
    orderBy: { name: 'asc' },
    include: { branch: { include: { areas: { where: { dealerId: null }, orderBy: { name: 'asc' } } } } },
  }));
}));

locationRouter.post('/', manage, asyncHandler(async (req, res) => {
  const body = locationInput.parse(req.body);
  const row = await prisma.location.create({ data: { ...body, code: body.code.toUpperCase() } });
  await audit(req, 'location.created', 'location', row.id, body);
  res.status(201).json(row);
}));

locationRouter.patch('/:id', manage, asyncHandler(async (req, res) => {
  const locationId = id.parse(req.params.id);
  const body = locationInput.extend({ isActive: z.boolean() }).partial().parse(req.body);
  const row = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM locations WHERE id = ${locationId} FOR UPDATE`;
    const location = await tx.location.findUnique({ where: { id: locationId }, include: { branch: true } });
    if (!location) return null;
    if (location.branch && body.city && body.city !== location.city) {
      throw Object.assign(new Error('Create a new location to configure coverage in another city'), { status: 409 });
    }
    if (location.branch && body.name) {
      await tx.branch.update({ where: { id: location.branch.id }, data: { name: body.name } });
    }
    return tx.location.update({ where: { id: locationId }, data: { ...body, code: body.code?.toUpperCase() } });
  });
  if (!row) return res.status(404).json({ message: 'Location not found' });
  await audit(req, 'location.updated', 'location', row.id, body);
  res.json(row);
}));

function saveCoverage(editing) {
  return asyncHandler(async (req, res) => {
    const locationId = id.parse(req.params.id);
    const areaId = editing ? id.parse(req.params.areaId) : null;
    const body = coverageInput.parse(req.body);
    const area = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM locations WHERE id = ${locationId} FOR UPDATE`;
      const location = await tx.location.findUnique({ where: { id: locationId }, include: { branch: true } });
      if (!location) return null;
      const parent = city.safeParse(location.city);
      if (!parent.success) throw Object.assign(new Error('Set a supported city on this location first'), { status: 400 });
      if (editing) {
        if (!location.branch || location.branch.dealerId !== null) return null;
        const current = await tx.area.findFirst({ where: { id: areaId, branchId: location.branch.id, dealerId: null } });
        if (!current) return null;
        return tx.area.update({ where: { id: current.id }, data: body });
      }
      const branch = location.branch ?? await tx.branch.create({
        data: { name: location.name, city: parent.data, code: 'DIR-' + randomUUID().slice(0, 13), locationId },
      });
      return tx.area.create({ data: { ...body, city: parent.data, branchId: branch.id } });
    });
    if (!area) return res.status(404).json({ message: editing ? 'Coverage area not found in this location' : 'Location not found' });
    await audit(req, editing ? 'location.coverage_updated' : 'location.coverage_created', 'area', area.id,
      { locationId, branchId: area.branchId, isActive: area.isActive });
    res.status(editing ? 200 : 201).json(area);
  });
}

locationRouter.post('/:id/coverage', manage, saveCoverage(false));
locationRouter.patch('/:id/coverage/:areaId', manage, saveCoverage(true));
