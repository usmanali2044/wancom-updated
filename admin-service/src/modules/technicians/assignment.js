import { randomUUID } from 'node:crypto';
import { prisma } from '../../lib/prisma.js';
import { customerService } from '../../integrations/customer-service.client.js';
import { activeJobStates, assignmentWindow, dayInPakistan, pakistanDay, rankTechnicians } from './policy.js';
export { dayInPakistan, rankTechnicians } from './policy.js';
export const jobTypes = ['installation', 'repair', 'maintenance'];
export const jobNumber = () => 'JOB-' + randomUUID().slice(0, 18).toUpperCase();
export const linkedJob = { supportTicketId: true, jobNumber: true, status: true, queueReason: true,
  scheduledAt: true, technician: { select: { staff: { select: { name: true, employeeCode: true } } } } };
export const publicJob = (job) => job ? { supportTicketId: job.supportTicketId, jobNumber: job.jobNumber,
  status: job.status, queueReason: job.queueReason, scheduledAt: job.scheduledAt,
  technician: job.technician ? { name: job.technician.staff.name, employeeCode: job.technician.staff.employeeCode } : null } : null;
export async function serializable(work) {
  for (let attempt = 0; ; attempt++) {
    try { return await prisma.$transaction(work, { isolationLevel: 'Serializable', timeout: 15000 }); }
    catch (error) { if (attempt === 2 || !['P2034', 'P2002'].includes(error.code)) throw error; }
  }
}
export async function availableProfiles(db, start, end, branchId, excludeJobId) {
  const day = new Date(pakistanDay(start) + 'T00:00:00Z');
  const people = await db.technician.findMany({
    where: { isAvailable: true, employmentStatus: 'active', OR: [{ terminationEffectiveDate: null }, { terminationEffectiveDate: { gt: day } }], ...(branchId ? { branchId } : {}), staff: { role: 'technician', status: 'active' } },
    include: { staff: { select: { id: true, name: true, employeeCode: true } },
      leaves: { where: { status: 'approved', startDate: { lte: day }, endDate: { gte: day } } },
      jobs: { where: { ...(excludeJobId ? { id: { not: excludeJobId } } : {}), status: { not: 'cancelled' },
        OR: [{ scheduledAt: { gte: start, lt: end } }, { scheduledAt: { lt: start }, status: { in: activeJobStates } },
          { completedAt: { gte: start, lt: end } }, { events: { some: { action: { in: ['completed', 'awaiting_approval'] }, createdAt: { gte: start, lt: end } } } }] },
        select: { id: true, status: true, events: { where: { action: { in: ['completed', 'awaiting_approval'] }, createdAt: { gte: start, lt: end } }, select: { id: true } } } } },
  });
  return people.map(({ jobs, leaves, ...p }) => {
    const workload = jobs.reduce((n, j) => n + (j.events.length || (j.status === 'completed' ? 1 : 0))
      + (['scheduled', 'in_progress', 'blocked'].includes(j.status) || ['awaiting_approval', 'approving'].includes(j.status) && !j.events.length ? 1 : 0), 0);
    return { ...p, workload, _count: { jobs: workload }, onLeave: leaves.length > 0 };
  });
}
export async function event(db, jobId, action, actorId, detail = {}) {
  await db.technicianJobEvent.create({ data: { jobId, action, actorId: actorId || null, detail } });
}
export async function dispatchJob(jobId, selectedId, actorId, reason, now = new Date()) {
  return serializable(async (tx) => {
    const job = await tx.technicianJob.findUnique({ where: { id: jobId } });
    if (!job) return null;
    if (job.status !== 'queued' && !selectedId) return job;
    if (selectedId && !['queued', 'scheduled', 'in_progress', 'blocked'].includes(job.status)) throw Object.assign(new Error('This job cannot be reassigned'), { status: 409 });
    const branch = job.branchId ? await tx.branch.findFirst({ where: { id: job.branchId, isActive: true } }) : null;
    const area = job.areaId ? await tx.area.findFirst({ where: { id: job.areaId, branchId: job.branchId, isActive: true } }) : null;
    let waiting = !branch || !area ? 'An active branch and coverage area must be configured' : assignmentWindow(branch, now);
    if (job.scheduledAt > now) waiting = 'Waiting for the scheduled visit date';
    let profile;
    if (!waiting) {
      const people = await availableProfiles(tx, ...dayInPakistan(now), job.branchId, job.id);
      profile = rankTechnicians(people, job.areaId, job.jobType, selectedId, job.branchId)[0];
      if (!profile) waiting = 'No eligible technician: check skills, coverage, availability and approved leave';
    }
    if (waiting) {
      if (selectedId) throw Object.assign(new Error(waiting), { status: 409 });
      return tx.technicianJob.update({ where: { id: job.id }, data: { queueReason: waiting } });
    }
    const explanation = selectedId ? `Manager reassignment: ${reason}` : `Automatic: matching branch, area and skill; ${profile.workload} jobs in current workload; lowest workload, technician ID tie-break; no daily task limit`;
    const updated = await tx.technicianJob.update({ where: { id: job.id }, data: { technicianId: profile.id, status: 'scheduled',
      scheduledAt: now, startedAt: null, completedAt: null, queueReason: null, blocker: null,
      assignmentReason: explanation, revision: { increment: 1 } } });
    await event(tx, job.id, job.technicianId ? 'reassigned' : 'assigned', actorId, { previousTechnicianId: job.technicianId, technicianId: profile.id, reason: explanation });
    return updated;
  });
}
export async function assignTicket(ticket, selectedId, actorId, reason) {
  if (ticket.status !== 'visit_requested' || ticket.category !== 'network') throw Object.assign(new Error('Only requested network visits can be assigned'), { status: 409 });
  const area = ticket.customer.areaId ? await prisma.area.findUnique({ where: { id: ticket.customer.areaId } }) : null;
  const job = await prisma.technicianJob.upsert({ where: { supportTicketId: ticket.id }, update: {}, create: {
    jobNumber: jobNumber(), customerId: ticket.customerId, supportTicketId: ticket.id, areaId: area?.id, branchId: area?.branchId,
    jobType: 'repair', description: ticket.number + ' · ' + ticket.subject, address: ticket.customer.address,
    customerName: ticket.customer.fullName, customerPhone: ticket.customer.phone, city: ticket.customer.city,
    scheduledAt: new Date(), status: 'queued', createdBy: actorId,
  } });
  if (job.status === 'cancelled') await serializable(async (tx) => {
    const changed = await tx.technicianJob.updateMany({ where: { id: job.id, status: 'cancelled' }, data: { status: 'queued', technicianId: null, scheduledAt: new Date(), startedAt: null, completedAt: null, queueReason: 'Customer requested another visit', revision: { increment: 1 } } });
    if (changed.count) await event(tx, job.id, 'reopened', actorId, { reason: 'Visit requested again after cancellation' });
  });
  return dispatchJob(job.id, selectedId, actorId, reason);
}
export async function queueInstallation(connection) {
  if (connection.status !== 'approved' || connection.installedAt || !connection.customerId) return null;
  const job = await prisma.technicianJob.upsert({ where: { connectionId: connection.id }, update: {}, create: {
    jobNumber: jobNumber(), connectionId: connection.id, customerId: connection.customerId,
    branchId: connection.branchId, areaId: connection.areaId, jobType: 'installation', status: 'queued',
    description: 'New connection installation', address: connection.address, city: connection.city,
    customerName: connection.fullName, customerPhone: connection.phone, latitude: connection.latitude, longitude: connection.longitude, scheduledAt: new Date(),
  } });
  return dispatchJob(job.id);
}
export async function releaseJobs(db, technicianId, actorId, reason, dateWhere = {}) {
  const rows = await db.technicianJob.findMany({ where: { technicianId, status: { in: ['scheduled', 'in_progress', 'blocked'] }, ...dateWhere } });
  for (const job of rows) {
    await db.technicianJob.update({ where: { id: job.id }, data: { technicianId: null, status: 'queued', queueReason: reason, startedAt: null, revision: { increment: 1 } } });
    await event(db, job.id, 'returned_to_queue', actorId, { technicianId, reason });
  }
}
export async function endEmployment(db, person, actorId, reason) {
  await db.technician.update({ where: { id: person.id }, data: { employmentStatus: 'terminated', isAvailable: false, terminationReason: reason, terminatedAt: new Date() } });
  await db.staffUser.update({ where: { id: person.staffId }, data: { status: 'disabled', passwordResetHash: null, passwordResetExpiresAt: null } });
  await db.refreshToken.updateMany({ where: { staffId: person.staffId, revokedAt: null }, data: { revokedAt: new Date() } });
  await releaseJobs(db, person.id, actorId, 'Technician employment ended');
  await db.auditLog.create({ data: { actorId, action: 'technician.terminated', targetType: 'technician', targetId: String(person.id), detail: { reason } } });
}
let retrying = false;
export async function retryQueue() {
  if (retrying) return;
  retrying = true;
  try {
    const due = await prisma.technician.findMany({ where: { employmentStatus: 'active', terminationEffectiveDate: { lte: new Date(pakistanDay() + 'T00:00:00Z') } } });
    for (const person of due) await serializable(async (tx) => {
      const current = await tx.technician.findFirst({ where: { id: person.id, employmentStatus: 'active' } });
      if (current) await endEmployment(tx, current, current.terminationRequestedBy, current.terminationReason);
    });
    const today = new Date(pakistanDay() + 'T00:00:00Z');
    const leaves = await prisma.technicianLeave.findMany({ where: { status: 'approved', startDate: { lte: today }, endDate: { gte: today } } });
    for (const leave of leaves) {
      const end = new Date(new Date(leave.endDate.getTime() + 86400000).toISOString().slice(0, 10) + 'T00:00:00+05:00');
      await serializable((tx) => releaseJobs(tx, leave.technicianId, leave.reviewedBy, 'Technician is on approved leave', { scheduledAt: { lt: end } }));
    }
    // Recover missed cross-service notifications. An upstream outage must not block the persisted local queue.
    const [support, applications] = await Promise.allSettled([customerService.get('/support/dispatch-queue'), customerService.post('/connections/installation-queue', {})]);
    const tickets = support.status === 'fulfilled' ? support.value.data : [];
    const connections = applications.status === 'fulfilled' ? applications.value.data : [];
    for (const ticket of tickets) if (ticket.status === 'visit_requested' && ticket.category === 'network') {
      const existing = await prisma.technicianJob.findUnique({ where: { supportTicketId: ticket.id } });
      if (!existing) await assignTicket((await customerService.get('/support/' + ticket.id)).data);
    }
    for (const connection of connections) await queueInstallation(connection);
    const queued = await prisma.technicianJob.findMany({ where: { status: 'queued', scheduledAt: { lte: new Date() } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 200 });
    for (const job of queued) await dispatchJob(job.id);
  } finally { retrying = false; }
}
