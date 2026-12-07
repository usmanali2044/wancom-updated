import { Router } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { asyncHandler } from '../../lib/async-handler.js';
import { audit } from '../../lib/audit.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';
import { sendAdminWelcome, sendManagerWelcome } from '../../mail/manager-welcome.js';
import { staffCreateSchema, staffUpdateSchema } from './staff.schema.js';

export function createStaffRouter(database = prisma) {
  const recordAudit = (req, action, type, id, detail, db = database) => audit(req, action, type, id, detail, db);
  const staffRouter = Router();
  const requireStaffRead = requirePermission('staff', 'read');
  staffRouter.use((req, res, next) => {
    if (req.user.role !== 'manager') return requireStaffRead(req, res, next);
    if (!req.user.dealerId && req.method === 'GET' && req.path === '/') return next();
    return res.status(403).json({ message: 'Managers can only view their technician accounts in Staff users' });
  });
  const dealerRoles = ['dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'];
  const staffSelect = { id: true, username: true, name: true, email: true, phone: true, employeeCode: true, role: true, status: true, technician: { select: { id: true } }, dealerId: true, dealer: { select: { id: true, code: true, businessName: true } }, allowedDealerIds: true, allowedBranchIds: true, createdAt: true, locations: { include: { location: true } }, permissions: true };

  function assertCanManage(actor, targetRole) {
    if (dealerRoles.includes(targetRole)) throw Object.assign(new Error('Manage dealer access on the Dealers page'), { status: 403 });
    const adminRoles = ['manager', 'finance', 'noc', 'support', 'technician'];
    if (actor.role === 'admin' && !adminRoles.includes(targetRole)) { const error = new Error('Admins can manage manager, finance, NOC, support, and technician accounts only'); error.status = 403; throw error; }
  }
  function assertDealerAssignment(role, dealerId) {
    if (['dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'].includes(role) && !dealerId) {
      const error = new Error('A dealer must be assigned to this role'); error.status = 400; throw error;
    }
  }
  async function assertManagerScope(role, dealerId, branchIds, locationIds) {
    if (role !== 'manager') return;
    if (branchIds?.length !== 1 || locationIds?.length !== 1) { const error = new Error('A manager must be assigned to exactly one branch and one location'); error.status = 400; throw error; }
    const branch = await database.branch.findUnique({ where: { id: Number(branchIds[0]) } });
    const location = await database.location.findUnique({ where: { id: Number(locationIds[0]) } });
    if (!branch?.isActive || !location?.isActive || location.city !== branch.city ||
        (dealerId ? branch.dealerId !== dealerId : branch.dealerId !== null || branch.locationId !== location.id)) {
      throw Object.assign(new Error('Select the active branch for this location'), { status: 400 });
    }
  }

  staffRouter.get('/', asyncHandler(async (req, res) => {
    let where = { role: { notIn: dealerRoles } };
    if (req.user.role === 'admin') {
      where = { role: { in: ['manager', 'finance', 'noc', 'support', 'technician'] } };
    } else if (req.user.role === 'manager') {
      where = { role: 'technician', technician: { managerId: req.user.id, branchId: { in: req.user.allowedBranchIds || [] } } };
    }
    res.json(await database.staffUser.findMany({ where, select: staffSelect, orderBy: { createdAt: 'desc' } }));
  }));

  staffRouter.post('/', requirePermission('staff', 'manage'), asyncHandler(async (req, res) => {
    const body = staffCreateSchema.parse(req.body); assertCanManage(req.user, body.role);
    if (body.role === 'technician') return res.status(400).json({ message: 'In Staff users, choose Technician to enter their employment and coverage details' });
    if (!['admin', 'manager'].includes(body.role)) return res.status(400).json({ message: 'Choose Admin or Manager to create a staff account' });
    if (body.role === 'manager' && body.dealerId) return res.status(400).json({ message: 'Assign new managers to a WANCOM location branch' });
    assertDealerAssignment(body.role, body.dealerId);
    await assertManagerScope(body.role, body.dealerId, body.allowedBranchIds, body.locationIds);
    const passwordHash = await bcrypt.hash(body.password, 10);
    try {
      const created = await database.$transaction(async (tx) => {
        const staff = await tx.staffUser.create({ data: {
          username: body.username?.toLowerCase() || null, name: body.name, email: body.email.toLowerCase(),
          phone: body.phone || null, employeeCode: body.employeeCode || null, passwordHash, role: body.role,
          dealerId: body.dealerId || null, allowedDealerIds: body.allowedDealerIds, allowedBranchIds: body.allowedBranchIds,
          status: body.status || 'active', createdBy: req.user.id,
          locations: { create: body.locationIds.map((locationId) => ({ locationId })) },
        }, select: staffSelect });
        await recordAudit(req, 'staff.created', 'staff', staff.id, { role: staff.role }, tx);
        return staff;
      });
      const sendWelcome = created.role === 'admin' ? sendAdminWelcome : sendManagerWelcome;
      const welcomeEmail = await sendWelcome(created, body.password, req.log);
      res.status(201).json({ ...created, welcomeEmail });
    } catch (error) {
      if (error.code !== 'P2002') throw error;
      const fields = [
        ['username', 'Username', body.username],
        ['email', 'Email address', body.email],
        ['employeeCode', 'Employee code', body.employeeCode],
      ];
      const conflicts = await Promise.all(fields.map(async ([key, label, value]) =>
        value && await database.staffUser.findFirst({ where: { [key]: value }, select: { id: true } }) ? label : null));
      const existing = conflicts.filter(Boolean);
      if (!existing.length) throw error;
      res.status(409).json({ message: `Already in use: ${existing.join(', ')}. Enter a different value and try again.` });
    }
  }));

  staffRouter.patch('/:id', requirePermission('staff', 'manage'), asyncHandler(async (req, res) => {
    const id = Number(req.params.id); const current = await database.staffUser.findUnique({ where: { id } });
    if (!current) return res.status(404).json({ message: 'Staff user not found' }); assertCanManage(req.user, current.role);
    if (current.role === 'technician' || req.body?.role === 'technician') return res.status(400).json({ message: 'Manage technician records in Technician operations. Only their reporting branch manager can terminate them.' });
    const body = staffUpdateSchema.parse(req.body); if (body.role) assertCanManage(req.user, body.role);
    if ((body.role || current.role) === 'manager' && body.dealerId && (current.role !== 'manager' || body.dealerId !== current.dealerId)) {
      return res.status(400).json({ message: 'Assign managers to a WANCOM location branch' });
    }
    assertDealerAssignment(body.role || current.role, body.dealerId !== undefined ? body.dealerId : current.dealerId);
    const scopeChanged = ['role', 'dealerId', 'allowedBranchIds', 'locationIds'].some((key) => body[key] !== undefined);
    if (scopeChanged || body.status === 'active') {
      await assertManagerScope(body.role || current.role, body.dealerId !== undefined ? body.dealerId : current.dealerId, body.allowedBranchIds ?? (Array.isArray(current.allowedBranchIds) ? current.allowedBranchIds : []), body.locationIds ?? (await database.staffLocation.findMany({ where: { staffId: id } })).map((row) => row.locationId));
    }
    const data = { username: body.username?.trim().toLowerCase(), name: body.name, email: body.email?.toLowerCase(), phone: body.phone, employeeCode: body.employeeCode, role: body.role, status: body.status, dealerId: body.dealerId, allowedDealerIds: body.allowedDealerIds, allowedBranchIds: body.allowedBranchIds };
    if (body.password) data.passwordHash = await bcrypt.hash(body.password, 10);
    if (body.password || body.status === 'disabled' || (body.role && body.role !== current.role)) {
      data.refreshTokens = { updateMany: { where: { revokedAt: null }, data: { revokedAt: new Date() } } };
    }
    if (body.locationIds) { data.locations = { deleteMany: {}, create: body.locationIds.map((locationId) => ({ locationId })) }; }
    const updated = await database.staffUser.update({ where: { id }, data, select: staffSelect });
    if (updated.role === 'technician') await database.technician.upsert({ where: { staffId: updated.id }, create: { staffId: updated.id }, update: {} });
    await recordAudit(req, 'staff.updated', 'staff', id, { role: updated.role, status: updated.status }); res.json(updated);
  }));

  staffRouter.delete('/:id', requirePermission('staff', 'delete'), asyncHandler(async (req, res) => {
    const id = Number(req.params.id); if (id === req.user.id) return res.status(400).json({ message: 'You cannot delete your own account' });
    const current = await database.staffUser.findUnique({ where: { id } }); if (!current) return res.status(404).json({ message: 'Staff user not found' });
    if (current.role === 'super_admin') return res.status(400).json({ message: 'Super Admin accounts cannot be deleted here' });
    if (current.role === 'technician') return res.status(400).json({ message: 'Technician history is preserved. Their branch manager can terminate employment in Technician operations.' });
    assertCanManage(req.user, current.role);
    const confirmation = z.object({ confirmationName: z.string() }).parse(req.body);
    if (confirmation.confirmationName.trim() !== current.name) return res.status(400).json({ message: 'Enter the exact staff name to confirm deletion' });
    await database.staffUser.delete({ where: { id } });
    await recordAudit(req, 'staff.deleted', 'staff', id, { role: current.role, name: current.name });
    res.json({ ok: true });
  }));

  staffRouter.put('/:id/permissions', requirePermission('staff', 'manage'), asyncHandler(async (req, res) => {
    if (req.user.role !== 'super_admin') return res.status(403).json({ message: 'Only Super Admin can override permissions' });
    const id = Number(req.params.id);
    const body = z.object({ permissions: z.array(z.object({ resource: z.string().min(2).max(50), action: z.string().min(2).max(30), isGranted: z.boolean() })) }).parse(req.body);
    await database.$transaction(async (tx) => {
      await tx.staffPermission.deleteMany({ where: { staffId: id } });
      if (body.permissions.length) await tx.staffPermission.createMany({ data: body.permissions.map((item) => ({ staffId: id, ...item })) });
    });
    await recordAudit(req, 'staff.permissions_updated', 'staff', id, { count: body.permissions.length });
    res.json(await database.staffUser.findUnique({ where: { id }, select: staffSelect }));
  }));

  return staffRouter;
}

export const staffRouter = createStaffRouter();
