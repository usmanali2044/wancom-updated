import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { customerService } from '../../integrations/customer-service.client.js';
import { asyncHandler as wrap } from '../../lib/async-handler.js';
import { prisma } from '../../lib/prisma.js';
import { audit } from '../../lib/audit.js';
import { allowRoles } from '../../middleware/auth.js';
import { assignTicket, availableProfiles, dayInPakistan, jobNumber, jobTypes, linkedJob, publicJob, rankTechnicians, serializable, dispatchJob, event, retryQueue } from './assignment.js';
import { assignmentWindow, jobScope } from './policy.js';
import { attachments, workforceRouter } from './workforce.routes.js';
const manage = allowRoles('super_admin', 'admin', 'manager');
const id = z.coerce.number().int().positive();
const staff = { select: { id: true, name: true, email: true, employeeCode: true } };
const wake = () => { void retryQueue().catch((error) => console.error('Dispatch retry failed', error.code || error.name)); };
export const internalDispatchRouter = Router();
internalDispatchRouter.use((req, res, next) => {
  const a = Buffer.from(req.get('x-service-secret') || ''); const b = Buffer.from(env.INTERNAL_SERVICE_SECRET);
  return a.length === b.length && timingSafeEqual(a, b) ? next() : res.status(401).json({ message: 'Invalid service credentials' });
});
const fieldTicket = async (ticketId) => (await customerService.get('/support/' + ticketId)).data;
internalDispatchRouter.post('/installation-proof', wrap(async (req, res) => {
  const body = z.object({ jobId: id, connectionId: z.uuid(), actorId: id }).parse(req.body);
  const manager = await prisma.staffUser.findFirst({ where: { id: body.actorId, role: 'manager', status: 'active' } });
  const job = manager && await prisma.technicianJob.findFirst({ where: { id: body.jobId, connectionId: body.connectionId, status: { in: ['approving', 'completed'] }, approvedBy: body.actorId, branchId: { in: manager.allowedBranchIds || [] } } });
  return job ? res.json({ ok: true }) : res.status(409).json({ message: 'Installation has no submitted completion for this branch manager' });
}));
internalDispatchRouter.post('/assign', wrap(async (req, res) => {
  const { ticketId } = z.object({ ticketId: id }).parse(req.body);
  const job = await assignTicket(await fieldTicket(ticketId));
  res.json(job ? [publicJob(job)] : []);
}));
internalDispatchRouter.post('/status', wrap(async (req, res) => {
  const { ids } = z.object({ ids: z.array(id).max(100) }).parse(req.body);
  const jobs = await prisma.technicianJob.findMany({ where: { supportTicketId: { in: ids } }, select: linkedJob });
  res.json(jobs.map(publicJob));
}));
internalDispatchRouter.post('/reopen', wrap(async (req, res) => {
  const { ticketId, reason } = z.object({ ticketId: id, reason: z.string().trim().min(5).max(1500) }).parse(req.body);
  await serializable(async (tx) => {
    const job = await tx.technicianJob.findUnique({ where: { supportTicketId: ticketId } });
    if (!job || !['completed', 'cancelled', 'queued'].includes(job.status)) throw Object.assign(new Error('Visit must be completed before reopening'), { status: 409 });
    if (job.status !== 'queued') {
      await tx.technicianJob.update({ where: { id: job.id }, data: { status: 'queued', technicianId: null, startedAt: null, completedAt: null, customerRating: null, queueReason: 'Customer reports the issue remains unresolved', revision: { increment: 1 } } });
      await event(tx, job.id, 'reopened', null, { reason });
    }
  });
  res.json({ ok: true }); wake();
}));
internalDispatchRouter.post('/rating', wrap(async (req, res) => {
  const { ticketId, rating } = z.object({ ticketId: id, rating: z.number().int().min(1).max(5) }).parse(req.body);
  await prisma.technicianJob.updateMany({ where: { supportTicketId: ticketId, status: 'completed' }, data: { customerRating: rating } }); res.json({ ok: true });
}));
export const technicianRouter = Router();
technicianRouter.use(allowRoles('super_admin', 'admin', 'manager', 'technician'));
technicianRouter.use(workforceRouter);
technicianRouter.get('/', wrap(async (req, res) => {
  res.json(await prisma.technicianJob.findMany({ where: jobScope(req.user), include: { technician: { select: { id: true, staff } }, events: { orderBy: { id: 'desc' }, take: 30 } }, orderBy: [{ scheduledAt: 'desc' }, { id: 'desc' }], take: 200 }));
}));
async function scopedTicket(req) {
  const ticket = await fieldTicket(id.parse(req.params.id));
  if (req.user.role === 'manager') {
    const area = ticket.customer.areaId ? await prisma.area.findFirst({ where: { id: ticket.customer.areaId, branchId: { in: req.user.allowedBranchIds || [] } } }) : null;
    if (!area) throw Object.assign(new Error('Ticket not found'), { status: 404 });
  }
  return ticket;
}
technicianRouter.get('/tickets', manage, wrap(async (req, res) => {
  const { data } = await customerService.post('/support/queue', req.user.role === 'manager' ? { branchIds: req.user.allowedBranchIds || [] } : {});
  const tickets = data;
  const jobs = await prisma.technicianJob.findMany({ where: { ...jobScope(req.user), supportTicketId: { in: tickets.map((t) => t.id) } }, include: { technician: { include: { staff } } } });
  res.json(tickets.map((ticket) => ({ ...ticket, job: jobs.find((j) => j.supportTicketId === ticket.id) || null })));
}));
technicianRouter.get('/tickets/:id', manage, wrap(async (req, res) => {
  const ticket = await scopedTicket(req);
  const area = ticket.customer.areaId ? await prisma.area.findUnique({ where: { id: ticket.customer.areaId }, include: { branch: true } }) : null;
  const reason = area?.branch ? assignmentWindow(area.branch) : 'Coverage area has no active branch';
  const ranked = ticket.status === 'visit_requested' && !reason ? rankTechnicians(await availableProfiles(prisma, ...dayInPakistan(), area.branchId), area.id, 'repair', undefined, area.branchId) : [];
  res.json({ ...ticket, waitingReason: reason, suggestions: ranked.map((p) => ({ id: p.id, name: p.staff.name, jobsToday: p._count.jobs })) });
}));
technicianRouter.post('/tickets/:id/reply', allowRoles('manager'), wrap(async (req, res) => {
  const ticket = await scopedTicket(req); const body = z.object({ text: z.string().trim().min(1).max(1500) }).parse(req.body);
  const { data } = await customerService.post('/support/' + ticket.id + '/reply', body);
  await audit(req, 'support_ticket.replied', 'support_ticket', ticket.id, {}); res.json(data);
}));
technicianRouter.post('/tickets/:id/assign', allowRoles('manager'), wrap(async (req, res) => {
  const ticket = await scopedTicket(req);
  const body = z.object({ technicianId: id.optional(), reason: z.string().trim().min(5).max(500).optional() }).parse(req.body);
  if (body.technicianId && !body.reason) return res.status(400).json({ message: 'Provide a reason for selecting or reassigning a technician' });
  const job = await assignTicket(ticket, body.technicianId, req.user.id, body.reason); res.json(publicJob(job));
}));
technicianRouter.get('/customers', manage, wrap(async (req, res) => {
  const search = z.string().trim().max(80).parse(req.query.search || ''); if (!search) return res.json([]);
  const { data } = await customerService.get('/customers', { params: { search, pageSize: 10, ...(req.user.role === 'manager' ? { branchIds: (req.user.allowedBranchIds || []).join(',') } : {}) } });
  let rows = data.items;
  if (req.user.role === 'manager') rows = rows.filter((c) => req.user.allowedBranchIds?.includes(c.branchId));
  res.json(rows.map(({ id, fullName, username, city, areaId }) => ({ id, fullName, username, city, areaId })));
}));
technicianRouter.post('/', allowRoles('manager'), wrap(async (req, res) => {
  const body = z.object({ technicianId: id.optional(), customerId: id, jobType: z.enum(jobTypes), description: z.string().trim().max(1500).optional(), scheduledAt: z.iso.datetime({ offset: true }) }).parse(req.body);
  const { data: customer } = await customerService.get('/customers/' + body.customerId);
  const area = customer.areaId ? await prisma.area.findFirst({ where: { id: customer.areaId, isActive: true }, include: { branch: true } }) : null;
  if (!area?.branch || req.user.role === 'manager' && !req.user.allowedBranchIds?.includes(area.branchId)) return res.status(404).json({ message: 'Customer coverage not found in your branch' });
  const row = await prisma.technicianJob.create({ data: { customerId: body.customerId, jobType: body.jobType, description: body.description,
    jobNumber: jobNumber(), scheduledAt: new Date(body.scheduledAt), status: 'queued', branchId: area.branchId, areaId: area.id,
    customerName: customer.fullName, customerPhone: customer.phone, address: customer.address, city: customer.city, createdBy: req.user.id } });
  await event(prisma, row.id, 'queued', req.user.id);
  const result = await dispatchJob(row.id, assignmentWindow(area.branch) || row.scheduledAt > new Date() ? undefined : body.technicianId, req.user.id, 'Manual visit creation'); res.status(201).json(result);
}));
technicianRouter.post('/:id/reassign', allowRoles('manager'), wrap(async (req, res) => {
  const body = z.object({ technicianId: id, reason: z.string().trim().min(5).max(500) }).parse(req.body);
  const job = await prisma.technicianJob.findFirst({ where: { id: id.parse(req.params.id), ...jobScope(req.user) } });
  if (!job) return res.status(404).json({ message: 'Job not found' });
  res.json(await dispatchJob(job.id, body.technicianId, req.user.id, body.reason));
}));
technicianRouter.post('/:id/installation-review', allowRoles('manager'), wrap(async (req, res) => {
  const body = z.object({ decision: z.enum(['approved', 'rejected']), reason: z.string().trim().min(5).max(1500) }).parse(req.body);
  const job = await prisma.technicianJob.findFirst({ where: { id: id.parse(req.params.id), ...jobScope(req.user), connectionId: { not: null }, status: { in: ['awaiting_approval', 'approving', 'completed'] } } });
  if (!job) return res.status(404).json({ message: 'Installation completion not found in your branch' });
  if (job.status === 'completed') return res.json(job);
  if (job.status === 'approving' && (job.approvedBy !== req.user.id || body.decision !== 'approved')) return res.status(409).json({ message: 'Installation approval is being processed. The reviewing manager can retry approval.' });
  if (body.decision === 'approved') {
    if (job.status !== 'approving') {
      const claimed = await prisma.technicianJob.updateMany({ where: { id: job.id, status: 'awaiting_approval' }, data: { status: 'approving', approvedBy: req.user.id } });
      if (!claimed.count) return res.status(409).json({ message: 'Installation review changed. Refresh and try again.' });
    }
    // Customer service verifies the same branch and requires this job's pending completion before installation can be recorded.
    try {
      await customerService.post('/connections/' + job.connectionId + '/install', { branchIds: req.user.allowedBranchIds || [], dealerId: null, actorId: req.user.id, technicianJobId: job.id }, { timeout: 45000 });
    } catch (error) {
      // A timeout can occur after Customer Service committed. Keep the recoverable approval claim until a retry confirms the result.
      if (error.response && error.response.status < 500) await prisma.technicianJob.updateMany({ where: { id: job.id, status: 'approving', approvedBy: req.user.id }, data: { status: 'awaiting_approval', approvedBy: null } });
      throw error;
    }
  }
  const updated = await serializable(async (tx) => {
    const result = await tx.technicianJob.updateMany({ where: { id: job.id, status: body.decision === 'approved' ? 'approving' : 'awaiting_approval', ...(body.decision === 'approved' ? { approvedBy: req.user.id } : {}) }, data: body.decision === 'approved'
      ? { status: 'completed', approvedBy: req.user.id, approvedAt: new Date() }
      : { status: 'blocked', blocker: body.reason, completedAt: null } });
    if (!result.count) throw Object.assign(new Error('Installation changed. Refresh and try again'), { status: 409 });
    await event(tx, job.id, 'installation_' + body.decision, req.user.id, { reason: body.reason });
    return tx.technicianJob.findUnique({ where: { id: job.id } });
  }); res.json(updated); wake();
}));
technicianRouter.patch('/:id', allowRoles('manager', 'technician'), wrap(async (req, res) => {
  const jobId = id.parse(req.params.id);
  const body = z.object({ status: z.enum(['scheduled', 'in_progress', 'blocked', 'completed', 'cancelled']), completionNote: z.string().trim().max(2000).optional(),
    reason: z.string().trim().min(5).max(1500).optional(), blocker: z.string().trim().max(1500).optional(), equipment: z.string().trim().max(1500).optional(), evidence: attachments.optional() }).parse(req.body);
  if (req.user.role === 'manager' && body.status !== 'cancelled' || req.user.role === 'technician' && body.status === 'cancelled') return res.status(403).json({ message: 'Managers cancel visits; the assigned technician records work progress' });
  if (body.status === 'cancelled' && !body.reason) return res.status(400).json({ message: 'A cancellation reason of at least 5 characters is required' });
  const result = await serializable(async (tx) => {
    const job = await tx.technicianJob.findFirst({ where: { id: jobId, ...jobScope(req.user) } });
    if (!job) throw Object.assign(new Error('Job not found'), { status: 404 });
    if (job.jobType !== 'installation' && body.equipment !== undefined) throw Object.assign(new Error('Installed equipment is only recorded for installation visits'), { status: 400 });
    if (job.status === body.status) return job;
    const transitions = { queued: ['cancelled'], scheduled: ['in_progress', 'cancelled'], in_progress: ['blocked', 'completed', 'cancelled'], blocked: ['in_progress', 'cancelled'] };
    if (!transitions[job.status]?.includes(body.status) || req.user.role === 'technician' && body.status === 'cancelled') throw Object.assign(new Error('This status change is unavailable'), { status: 409 });
    if (body.status === 'in_progress') {
      const person = await tx.technician.findUnique({ where: { id: job.technicianId } });
      const day = new Date(new Date(Date.now() + 18000000).toISOString().slice(0, 10) + 'T00:00:00Z');
      const onLeave = await tx.technicianLeave.count({ where: { technicianId: person.id, status: 'approved', startDate: { lte: day }, endDate: { gte: day } } });
      if (person.employmentStatus !== 'active' || onLeave) throw Object.assign(new Error('Technician is unavailable or on approved leave'), { status: 409 });
      if (await tx.technicianJob.count({ where: { technicianId: job.technicianId, id: { not: job.id }, status: 'in_progress' } })) throw Object.assign(new Error('Finish or block your current visit before starting another'), { status: 409 });
    }
    if (body.status === 'completed' && !body.completionNote?.trim()) throw Object.assign(new Error('Completion notes are required'), { status: 400 });
    if (body.status === 'blocked' && !body.blocker?.trim()) throw Object.assign(new Error('Describe why this job is blocked'), { status: 400 });
    const status = body.status === 'completed' && job.connectionId ? 'awaiting_approval' : body.status;
    const updated = await tx.technicianJob.update({ where: { id: job.id }, data: { status,
      startedAt: body.status === 'in_progress' ? job.startedAt || new Date() : undefined,
      completedAt: body.status === 'completed' ? new Date() : undefined,
      completionNote: body.status === 'completed' ? body.completionNote : undefined,
      equipment: body.status === 'completed' ? body.equipment : undefined, evidence: body.status === 'completed' ? body.evidence : undefined, blocker: body.status === 'blocked' ? body.blocker : undefined, revision: { increment: 1 } } });
    await event(tx, job.id, status, req.user.id, { note: body.completionNote || body.blocker || '', ...(body.status === 'cancelled' ? { reason: body.reason } : {}) }); return updated;
  }); res.json(result); wake();
}));
