import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { audit } from '../../lib/audit.js';
import { asyncHandler as wrap } from '../../lib/async-handler.js';
import { allowRoles } from '../../middleware/auth.js';
import { sendTechnicianMail } from '../../mail/technician-mail.js';
import { dayInPakistan, pakistanDay, technicianScope, jobScope, skillTypes, activeJobStates } from './policy.js';
import { serializable, releaseJobs, retryQueue, endEmployment } from './assignment.js';
import { emailTechnicianAccess } from './access-email.js';
export const workforceRouter = Router();
const manage = allowRoles('super_admin', 'admin', 'manager');
const admin = allowRoles('super_admin', 'admin');
const id = z.coerce.number().int().positive();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s, 'Enter a valid date');
export const attachments = z.array(z.object({ name: z.string().max(120), url: z.string().max(500000).refine((s) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s) || /^https:\/\/[^\s]+$/.test(s), 'Use an image upload or HTTPS attachment URL') })).max(3);
const staff = { select: { id: true, name: true, email: true, username: true, phone: true, employeeCode: true, status: true, mustChangePassword: true } };
const wake = () => { void retryQueue().catch((error) => console.error('Dispatch retry failed', error.code || error.name)); };
async function ownProfile(req, technicianId, db = prisma) {
  const profile = await db.technician.findFirst({ where: { id: technicianId, ...technicianScope(req.user) }, include: { staff } });
  if (!profile) throw Object.assign(new Error('Technician not found'), { status: 404 });
  return profile;
}
async function validateCoverage(db, branchId, managerId, areas) {
  const branch = await db.branch.findFirst({ where: { id: branchId, isActive: true, dealerId: null } });
  const manager = await db.staffUser.findFirst({ where: { id: managerId, role: 'manager', status: 'active', dealerId: null } });
  if (!branch || !manager || !manager.allowedBranchIds?.includes(branchId)) throw Object.assign(new Error('Choose an active reporting manager from this branch'), { status: 400 });
  if (await db.area.count({ where: { id: { in: areas }, branchId, isActive: true } }) !== areas.length) throw Object.assign(new Error('All coverage areas must belong to the selected branch'), { status: 400 });
}
workforceRouter.get('/profiles', manage, wrap(async (req, res) => {
  const [start, end] = dayInPakistan();
  const branchWhere = req.user.role === 'manager' ? { id: { in: req.user.allowedBranchIds || [] } } : {};
  const [people, areas, branches, managers] = await Promise.all([
    prisma.technician.findMany({ where: technicianScope(req.user), include: { staff,
      leaves: { where: { status: 'approved', startDate: { lte: new Date(pakistanDay() + 'T00:00:00Z') }, endDate: { gte: new Date(pakistanDay() + 'T00:00:00Z') } } },
      _count: { select: { jobs: { where: { status: { notIn: ['cancelled', 'queued'] }, OR: [{ scheduledAt: { gte: start, lt: end } }, { scheduledAt: { lt: start }, status: { in: activeJobStates } }] } } } } }, orderBy: { id: 'asc' } }),
    prisma.area.findMany({ where: { isActive: true, branch: { isActive: true, ...branchWhere } }, include: { branch: { select: { name: true } } } }),
    prisma.branch.findMany({ where: { isActive: true, dealerId: null, ...branchWhere }, select: { id: true, name: true, city: true, workingDays: true, holidays: true } }),
    prisma.staffUser.findMany({ where: { role: 'manager', status: 'active', dealerId: null }, select: { id: true, name: true, allowedBranchIds: true } }),
  ]);
  res.json({ people: people.map(({ cnic, address, emergencyContact, photo, terminationReason, leaves, ...p }) => ({ ...p, cnicMasked: cnic ? '*****-*******-' + cnic.slice(-1) : null, onLeave: leaves.length > 0 })), areas, branches,
    managers: managers.filter((m) => branches.some((b) => m.allowedBranchIds?.includes(b.id))) });
}));
workforceRouter.get('/profiles/:id', manage, wrap(async (req, res) => {
  const profile = await ownProfile(req, id.parse(req.params.id));
  await audit(req, 'technician.record_viewed', 'technician', profile.id, {});
  res.json(profile);
}));
const profileFields = z.object({ branchId: id, managerId: id, skills: z.array(z.enum(skillTypes)).min(1).max(2), assignedAreaIds: z.array(id).min(1).max(100).transform((xs) => [...new Set(xs)]), isAvailable: z.boolean().default(true) });
workforceRouter.post('/profiles', manage, wrap(async (req, res) => {
  const body = profileFields.extend({ name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(160), phone: z.string().trim().regex(/^(?:\+92|0)3\d{9}$/),
    cnic: z.string().regex(/^\d{5}-\d{7}-\d$/), address: z.string().trim().min(8).max(1000), emergencyContact: z.string().trim().min(5).max(200), joinedAt: date,
    photo: z.string().max(500000).refine((s) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s), 'Upload a JPG, PNG or WebP photo').optional() }).parse(req.body);
  if (req.user.role === 'manager' && (req.user.dealerId || body.managerId !== req.user.id ||
      !req.user.allowedBranchIds?.includes(body.branchId))) {
    return res.status(403).json({ message: 'Managers can register technicians only for their own WANCOM branch' });
  }
  const suffix = randomBytes(5).toString('hex');
  const username = 'tech.' + suffix;
  const password = 'Wc!' + randomBytes(15).toString('base64url');
  const passwordHash = await bcrypt.hash(password, 10);
  const { name, email, phone, ...profile } = body;
  const created = await serializable(async (tx) => {
    await validateCoverage(tx, body.branchId, body.managerId, body.assignedAreaIds);
    const person = await tx.staffUser.create({ data: { name, email: email.toLowerCase(), phone, username, employeeCode: 'TECH-' + suffix.toUpperCase(), role: 'technician', passwordHash,
      mustChangePassword: true, temporaryPasswordExpiresAt: new Date(Date.now() + 172800000), createdBy: req.user.id,
      technician: { create: { ...profile, joinedAt: new Date(profile.joinedAt + 'T00:00:00Z') } } }, select: { ...staff.select, technician: { select: { id: true } } } });
    await audit(req, 'technician.registered', 'staff', person.id, { branchId: body.branchId }, tx);
    return person;
  });
  const welcomeEmail = await sendTechnicianMail(created, { password }, req.log);
  const { technician, ...account } = created;
  res.status(201).json({ ...account, technicianId: technician.id, welcomeEmail });
  wake();
}));
workforceRouter.patch('/profiles/:id', manage, wrap(async (req, res) => {
  const technicianId = id.parse(req.params.id);
  const body = profileFields.parse(req.body);
  await serializable(async (tx) => {
    const current = await ownProfile(req, technicianId, tx);
    if (current.employmentStatus !== 'active') throw Object.assign(new Error('Terminated technicians cannot be made available'), { status: 409 });
    if (req.user.role === 'manager' && (body.branchId !== current.branchId || body.managerId !== current.managerId)) throw Object.assign(new Error('Only an administrator can transfer branch ownership'), { status: 403 });
    await validateCoverage(tx, body.branchId, body.managerId, body.assignedAreaIds);
    const changed = current.branchId !== body.branchId || current.managerId !== body.managerId;
    if (changed) {
      const pendingApproval = await tx.technicianJob.count({ where: { technicianId, status: 'awaiting_approval' } });
      if (pendingApproval) throw Object.assign(new Error('Review pending installation completions before transferring this technician'), { status: 409 });
      await tx.technicianLeave.updateMany({ where: { technicianId, status: 'pending' }, data: { status: 'rejected', response: 'Reporting manager changed. Please submit the request to your new manager.', reviewedBy: req.user.id, reviewedAt: new Date() } });
    }
    await tx.technician.update({ where: { id: technicianId }, data: body });
    // Recheck unfinished work when coverage, skills or availability changes, preserving its event history.
    if (changed || !body.isAvailable || JSON.stringify(current.assignedAreaIds) !== JSON.stringify(body.assignedAreaIds) || JSON.stringify(current.skills) !== JSON.stringify(body.skills)) await releaseJobs(tx, technicianId, req.user.id, 'Technician profile or branch assignment changed');
    await audit(req, 'technician.profile_updated', 'technician', technicianId, { ...body, previousBranchId: current.branchId, previousManagerId: current.managerId }, tx);
  });
  res.json({ ok: true }); wake();
}));
workforceRouter.post('/profiles/:id/resend-access', admin, wrap(async (req, res) => {
  const person = await ownProfile(req, id.parse(req.params.id));
  const result = await emailTechnicianAccess(person, req.log);
  await audit(req, 'technician.access_email_retried', 'technician', person.id, result);
  res.json(result);
}));
workforceRouter.post('/profiles/:id/email-access', manage, wrap(async (req, res) => {
  const person = await ownProfile(req, id.parse(req.params.id));
  if (req.user.role === 'manager' && (req.user.dealerId || person.managerId !== req.user.id)) {
    return res.status(403).json({ message: 'Only the reporting manager can resend access for this technician' });
  }
  const result = await emailTechnicianAccess(person, req.log);
  await audit(req, 'technician.access_email_sent', 'technician', person.id, result);
  res.json(result);
}));
workforceRouter.post('/profiles/:id/terminate', allowRoles('manager'), wrap(async (req, res) => {
  const body = z.object({ reason: z.string().trim().min(10).max(1500), effectiveDate: date }).parse(req.body);
  if (body.effectiveDate < pakistanDay()) return res.status(400).json({ message: 'Choose today or a future effective date' });
  await serializable(async (tx) => {
    const person = await ownProfile(req, id.parse(req.params.id), tx);
    if (person.managerId !== req.user.id) throw Object.assign(new Error('Only the reporting branch manager can terminate this technician'), { status: 403 });
    await tx.technician.update({ where: { id: person.id }, data: { terminationReason: body.reason, terminationRequestedBy: req.user.id, terminationEffectiveDate: new Date(body.effectiveDate + 'T00:00:00Z') } });
    if (body.effectiveDate === pakistanDay()) await endEmployment(tx, person, req.user.id, body.reason);
    else await audit(req, 'technician.termination_scheduled', 'technician', person.id, body, tx);
  });
  res.json({ ok: true }); wake();
}));
workforceRouter.get('/me', allowRoles('technician'), wrap(async (req, res) => {
  // Identity comes only from the authenticated session, never a requested staff ID.
  const profile = await prisma.technician.findUnique({ where: { staffId: req.user.id }, include: { staff } });
  if (!profile) return res.status(404).json({ message: 'Your technician profile has not been set up. Contact your manager.' });
  const today = new Date(pakistanDay() + 'T00:00:00Z');
  const [branch, manager, areas, leaveCount] = await Promise.all([
    profile.branchId ? prisma.branch.findUnique({ where: { id: profile.branchId }, select: { id: true, name: true, city: true, location: { select: { name: true } } } }) : null,
    profile.managerId ? prisma.staffUser.findFirst({ where: { id: profile.managerId, role: 'manager' }, select: { id: true, name: true } }) : null,
    prisma.area.findMany({ where: { id: { in: Array.isArray(profile.assignedAreaIds) ? profile.assignedAreaIds.filter(Number.isInteger) : [] }, branchId: profile.branchId }, select: { id: true, name: true, city: true, isActive: true }, orderBy: { name: 'asc' } }),
    prisma.technicianLeave.count({ where: { technicianId: profile.id, status: 'approved', startDate: { lte: today }, endDate: { gte: today } } }),
  ]);
  res.set('Cache-Control', 'no-store');
  res.json({ ...profile, branch, manager, areas, onLeave: leaveCount > 0 });
}));
workforceRouter.get('/leaves', wrap(async (req, res) => {
  res.json(await prisma.technicianLeave.findMany({ where: req.user.role === 'manager' ? { branchId: { in: req.user.allowedBranchIds || [] } } : { technician: technicianScope(req.user) }, include: { technician: { select: { id: true, managerId: true, staff } } }, orderBy: { createdAt: 'desc' }, take: 200 }));
}));
workforceRouter.post('/leaves', allowRoles('technician'), wrap(async (req, res) => {
  const body = z.object({ startDate: date, endDate: date, reason: z.string().trim().min(10).max(2000) }).parse(req.body);
  if (body.startDate < pakistanDay() || body.endDate < body.startDate) return res.status(400).json({ message: 'Choose a valid leave range starting today or later' });
  const row = await serializable(async (tx) => {
    const person = await tx.technician.findUnique({ where: { staffId: req.user.id } });
    if (!person?.branchId || !person.managerId) throw Object.assign(new Error('A branch and reporting manager must be assigned first'), { status: 409 });
    const startDate = new Date(body.startDate + 'T00:00:00Z'); const endDate = new Date(body.endDate + 'T00:00:00Z');
    if (await tx.technicianLeave.count({ where: { technicianId: person.id, status: { in: ['pending', 'approved'] }, startDate: { lte: endDate }, endDate: { gte: startDate } } })) throw Object.assign(new Error('A pending or approved request already covers these dates'), { status: 409 });
    const created = await tx.technicianLeave.create({ data: { ...body, startDate, endDate, technicianId: person.id, branchId: person.branchId, managerId: person.managerId } });
    await audit(req, 'technician.leave_requested', 'technician_leave', created.id, {}, tx); return created;
  });
  res.status(201).json(row);
}));
workforceRouter.post('/leaves/:id/review', allowRoles('manager'), wrap(async (req, res) => {
  const body = z.object({ status: z.enum(['approved', 'rejected']), response: z.string().trim().max(1500).default('') }).parse(req.body);
  await serializable(async (tx) => {
    const leave = await tx.technicianLeave.findFirst({ where: { id: id.parse(req.params.id), status: 'pending', branchId: { in: req.user.allowedBranchIds || [] }, technician: { managerId: req.user.id } } });
    if (!leave) throw Object.assign(new Error('Pending leave request not found for your technicians'), { status: 404 });
    await tx.technicianLeave.update({ where: { id: leave.id }, data: { ...body, reviewedBy: req.user.id, reviewedAt: new Date() } });
    if (body.status === 'approved') {
      const start = new Date(leave.startDate.toISOString().slice(0, 10) + 'T00:00:00+05:00');
      const end = new Date(new Date(leave.endDate.getTime() + 86400000).toISOString().slice(0, 10) + 'T00:00:00+05:00');
      await releaseJobs(tx, leave.technicianId, req.user.id, 'Technician is on approved leave', { OR: [{ scheduledAt: { gte: start, lt: end } }, ...(start <= new Date() && end > new Date() ? [{ scheduledAt: { lt: start }, status: { in: ['scheduled', 'in_progress', 'blocked'] } }] : [])] });
    }
    await audit(req, 'technician.leave_' + body.status, 'technician_leave', leave.id, { response: body.response }, tx);
  });
  res.json({ ok: true }); wake();
}));
workforceRouter.get('/profiles/:id/messages', wrap(async (req, res) => {
  const person = await ownProfile(req, id.parse(req.params.id));
  if (req.user.role !== 'technician' && person.managerId !== req.user.id) return res.status(403).json({ message: 'Chat is private to the technician and reporting manager' });
  const where = { technicianId: person.id, managerId: person.managerId, branchId: person.branchId };
  await prisma.technicianMessage.updateMany({ where: { ...where, senderId: { not: req.user.id }, readAt: null }, data: { readAt: new Date() } });
  res.json(await prisma.technicianMessage.findMany({ where, orderBy: { id: 'desc' }, take: 100 }).then((rows) => rows.reverse()));
}));
workforceRouter.post('/profiles/:id/messages', wrap(async (req, res) => {
  const person = await ownProfile(req, id.parse(req.params.id));
  if (req.user.role !== 'technician' && person.managerId !== req.user.id) return res.status(403).json({ message: 'Only the reporting manager and technician can send messages' });
  if (!person.managerId || !person.branchId) return res.status(409).json({ message: 'A reporting manager is required' });
  const body = z.object({ text: z.string().trim().min(1).max(2000), jobId: id.optional(), attachments: attachments.default([]) }).parse(req.body);
  if (body.jobId && !await prisma.technicianJob.findFirst({ where: { id: body.jobId, technicianId: person.id, branchId: person.branchId } })) return res.status(400).json({ message: 'Choose one of this technician’s jobs' });
  res.status(201).json(await prisma.technicianMessage.create({ data: { ...body, technicianId: person.id, branchId: person.branchId, managerId: person.managerId, senderId: req.user.id } }));
}));
workforceRouter.get('/notifications', wrap(async (req, res) => {
  const [unreadMessages, pendingLeaves, approvals, newJobs] = await Promise.all([
    prisma.technicianMessage.count({ where: { readAt: null, senderId: { not: req.user.id }, ...(req.user.role === 'manager' ? { managerId: req.user.id, branchId: { in: req.user.allowedBranchIds || [] } } : { technician: { staffId: req.user.id } }) } }),
    req.user.role === 'manager' ? prisma.technicianLeave.count({ where: { status: 'pending', technician: { managerId: req.user.id }, branchId: { in: req.user.allowedBranchIds || [] } } }) : 0,
    prisma.technicianJob.count({ where: { ...jobScope(req.user), status: 'awaiting_approval' } }),
    prisma.technicianJob.count({ where: { ...jobScope(req.user), status: 'scheduled' } }),
  ]); res.json({ unreadMessages, pendingLeaves, approvals, newJobs });
}));
workforceRouter.get('/reports', wrap(async (req, res) => {
  const period = z.enum(['week', 'month']).default('week').parse(req.query.period);
  const now = new Date(); const [today] = dayInPakistan(now); const start = new Date(today.getTime() - (period === 'week' ? 6 : 29) * 86400000);
  const [jobs, people] = await Promise.all([
    prisma.technicianJob.findMany({ where: { ...jobScope(req.user), OR: [{ scheduledAt: { gte: start } }, { completedAt: { gte: start } }, { status: { in: ['queued', ...activeJobStates] } }] }, include: { events: { where: { createdAt: { gte: start } } } } }),
    prisma.technician.findMany({ where: technicianScope(req.user), include: { staff } }),
  ]);
  const metrics = (rows) => {
    const done = rows.filter((j) => j.status === 'completed' && j.completedAt >= start);
    const times = done.filter((j) => j.startedAt && j.completedAt).map((j) => (j.completedAt - j.startedAt) / 3600000);
    const ratings = done.filter((j) => j.customerRating).map((j) => j.customerRating);
    return { assigned: rows.filter((j) => j.technicianId && j.scheduledAt >= start).length, completed: done.length,
      installations: done.filter((j) => j.jobType === 'installation').length, repairs: done.filter((j) => j.jobType !== 'installation').length,
      pending: rows.filter((j) => ['queued', ...activeJobStates].includes(j.status)).length, blocked: rows.filter((j) => j.status === 'blocked').length,
      overdue: rows.filter((j) => activeJobStates.includes(j.status) && j.scheduledAt < today).length,
      reopened: rows.flatMap((j) => j.events).filter((e) => e.action === 'reopened').length,
      firstVisitResolved: done.filter((j) => !j.events.some((e) => e.action === 'reopened')).length,
      avgWorkHours: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null,
      avgRating: ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null };
  };
  const events = jobs.flatMap((j) => j.events.map((e) => ({ ...e, jobNumber: j.jobNumber }))).sort((a, b) => b.createdAt - a.createdAt).slice(0, 200);
  res.json({ period, start, end: now, totals: metrics(jobs), people: people.map((p) => ({ id: p.id, name: p.staff.name, ...metrics(jobs.filter((j) => j.technicianId === p.id)) })), events });
}));
workforceRouter.patch('/branches/:id/calendar', manage, wrap(async (req, res) => {
  const branchId = id.parse(req.params.id);
  if (req.user.role === 'manager' && !req.user.allowedBranchIds?.includes(branchId)) return res.status(404).json({ message: 'Branch not found' });
  const body = z.object({ workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7), holidays: z.array(date).max(100) }).parse(req.body);
  await prisma.branch.update({ where: { id: branchId }, data: body });
  await audit(req, 'branch.calendar_updated', 'branch', branchId, body); res.json({ ok: true }); wake();
}));
