import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { audit } from '../../lib/audit.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { allowRoles, scopedBranchIds, scopedCities } from '../../middleware/auth.js';
import { customerService } from '../../integrations/customer-service.client.js';
import { billingHeaders, billingService } from '../../integrations/billing-service.client.js';
import { isWithinCoverage } from './coverage.js';

export const publicConnectionRouter = Router();
export const connectionRouter = Router();
connectionRouter.use(allowRoles('manager', 'admin', 'super_admin'));

const application = z.object({
  submissionKey: z.uuid(),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().pipe(z.email().max(120)).transform((value) => value.toLowerCase()),
  phone: z.string().trim().max(24).transform((value) => value.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^(?:\+92|0)3\d{9}$/, 'Use a Pakistani mobile number, e.g. +923001234567'))
    .transform((value) => value.startsWith('0') ? `+92${value.slice(1)}` : value),
  cnic: z.string().trim().regex(/^(?:\d{13}|\d{5}-\d{7}-\d)$/, 'Enter a 13-digit CNIC').transform((value) => value.replaceAll('-', ''))
    .transform((digits) => `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`),
  address: z.string().trim().min(8).max(400),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  notes: z.string().trim().max(600).optional(),
  areaId: z.number().int().positive(),
  packageId: z.number().int().positive(),
});

const coveredArea = {
  isActive: true,
  city: { in: ['Karachi', 'Islamabad', 'Rawalpindi'] },
  dealerId: null,
  branch: { is: { isActive: true, dealerId: null, location: { is: { isActive: true } } } },
  coverageLatitude: { not: null },
  coverageLongitude: { not: null },
  coverageRadiusMeters: { gt: 0 },
};
const areaSelect = {
  id: true, name: true, city: true,
  coverageLatitude: true, coverageLongitude: true, coverageRadiusMeters: true,
  branch: { select: { id: true, city: true, location: { select: { city: true } } } },
};
const matchesBranch = (area) => area.branch?.city === area.city && area.branch?.location?.city === area.city;

publicConnectionRouter.get('/options', asyncHandler(async (_req, res) => {
  const [{ data: packages }, areas] = await Promise.all([
    customerService.get('/connections/catalog'),
    prisma.area.findMany({ where: coveredArea, select: areaSelect, orderBy: [{ city: 'asc' }, { name: 'asc' }] }),
  ]);
  res.json({ packages, areas: areas.filter(matchesBranch).map(({ id, name, city, coverageLatitude, coverageLongitude, coverageRadiusMeters }) => ({
    id, name, city, coverageLatitude, coverageLongitude, coverageRadiusMeters,
  })) });
}));

publicConnectionRouter.post('/password-setup', asyncHandler(async (req, res) => {
  const body = z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    password: z.string().min(8).max(72),
    confirmPassword: z.string().max(72),
  }).parse(req.body);
  res.set('Cache-Control', 'no-store');
  try {
    const { data } = await customerService.post('/connections/password-setup', body);
    res.json(data);
  } catch (error) {
    if (error.response) throw error;
    throw Object.assign(new Error('Password setup is temporarily unavailable'), { status: 502 });
  }
}));

publicConnectionRouter.post('/', asyncHandler(async (req, res) => {
  const input = application.parse(req.body);
  const area = await prisma.area.findFirst({ where: { id: input.areaId, ...coveredArea }, select: areaSelect });
  if (!area || !matchesBranch(area)) throw Object.assign(new Error('Select a covered area'), { status: 400 });
  if (!isWithinCoverage(area, input.latitude, input.longitude)) {
    return res.status(422).json({ message: 'The installation pin is outside the selected area. Move the pin into coverage or change the area.' });
  }
  const { data } = await customerService.post('/connections/submit', {
    ...input, branchId: area.branch.id, dealerId: null, city: area.city, areaName: area.name,
  }, { timeout: 45000 });
  res.status(201).json(data);
}));

function scope(user) {
  if (user.role !== 'manager') return {};
  return { branchIds: scopedBranchIds(user), dealerId: user.dealerId ?? null, cities: scopedCities(user) };
}

const reference = (req) => z.uuid().parse(req.params.id);
async function change(req, action, fields = {}) {
  const id = reference(req);
  const { data } = await customerService.post(`/connections/${id}/${action}`, { ...fields, ...scope(req.user) },
    ['review', 'install', 'resend-setup'].includes(action) ? { timeout: 45000 } : undefined);
  return data;
}

connectionRouter.get('/', asyncHandler(async (req, res) => {
  const view = z.enum(['approval', 'payment']).optional().parse(req.query.view);
  const { data } = await customerService.post('/connections/list', { ...scope(req.user), view });
  res.json(data);
}));

connectionRouter.get('/summary', asyncHandler(async (req, res) => {
  const { data } = await customerService.post('/connections/summary', scope(req.user));
  res.json(data);
}));

connectionRouter.post('/:id/review', asyncHandler(async (req, res) => {
  const fields = z.object({
    decision: z.enum(['approved', 'rejected']),
    cnic: z.string().trim().regex(/^\d{5}-\d{7}-\d$/).optional(),
    staffNote: z.string().trim().max(400).optional(),
  }).parse(req.body);
  const data = await change(req, 'review', { ...fields, actorId: req.user.id });
  if (data.mailSent !== null) await audit(req, `connection.${fields.decision}`, 'connection', data.id, { customerId: data.customerId });
  res.json(data);
}));

connectionRouter.post('/:id/install', asyncHandler(async (req, res) => {
  const data = await change(req, 'install');
  if (data.changed) await audit(req, 'connection.installed', 'connection', data.id, { customerId: data.customerId });
  res.json(data);
}));

connectionRouter.post('/:id/resend-setup', asyncHandler(async (req, res) => {
  const data = await change(req, 'resend-setup');
  await audit(req, 'connection.setup_email_retried', 'connection', reference(req), { sent: data.setupMailSent });
  res.json(data);
}));

connectionRouter.post('/:id/provision', asyncHandler(async (req, res) => {
  const fields = z.object({
    password: z.string().min(12).max(72),
    staticIp: z.string().trim().max(15).optional(),
    mac: z.string().trim().max(17).optional(),
  }).parse(req.body);
  const data = await change(req, 'provision', fields);
  await audit(req, 'connection.provisioned', 'connection', data.id, { customerId: data.customerId });
  res.json(data);
}));

connectionRouter.post('/:id/invoice', asyncHandler(async (req, res) => {
  const { customerId } = await change(req, 'invoice-target');
  const { data } = await billingService.post(`/internal/invoices/initial/${customerId}`, {}, {
    headers: billingHeaders(req.user, req.headers['x-request-id']),
    timeout: 45000,
  });
  res.json(data);
}));
