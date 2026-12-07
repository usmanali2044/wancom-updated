import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import bcrypt from 'bcrypt';
import { prisma } from '../src/lib/prisma.js';
import { env } from '../src/config/env.js';
import { app } from '../src/app.js';
import { dispatchJob, availableProfiles, releaseJobs } from '../src/modules/technicians/assignment.js';
import { dayInPakistan, pakistanDay } from '../src/modules/technicians/policy.js';

test('local workforce: auth, branch isolation, dispatch, leave, chat, status, and retained termination history', { skip: process.env.WORKFORCE_DB_TEST !== 'true' }, async () => {
  // All fixtures belong to this unique run. Cleanup never touches real project records.
  env.MAIL_USER = ''; // Never send email to fixture accounts.
  const key = 'wf' + randomUUID().slice(0, 6); const password = 'Fixture!Password27';
  const staffIds = []; const branchIds = []; const locationIds = []; const areaIds = []; const techIds = []; const jobIds = [];
  const hash = await bcrypt.hash(password, 10);
  let server;
  const fixed = new Date(pakistanDay() + 'T10:00:00+05:00');
  const now = new Date(); const weekday = new Date(fixed.getTime() + 18000000).getUTCDay();
  try {
    const staff = async (name, role, extra = {}) => {
      const p = await prisma.staffUser.create({ data: { name, email: name + '@' + key + '.invalid', username: name + key, passwordHash: hash, role, ...extra } }); staffIds.push(p.id); return p;
    };
    const branch = async (n) => {
      const location = await prisma.location.create({ data: { code: key + n, name: key + n, city: 'Test city ' + n } }); locationIds.push(location.id);
      const b = await prisma.branch.create({ data: { code: key + n, name: key + n, city: location.city, locationId: location.id, workingDays: [weekday] } }); branchIds.push(b.id);
      const area = await prisma.area.create({ data: { name: key + n, city: b.city, branchId: b.id } }); areaIds.push(area.id);
      const m = await staff('manager' + n, 'manager', { allowedBranchIds: [b.id], locations: { create: { locationId: location.id } } });
      return { ...b, area, manager: m };
    };
    const a = await branch('a'); const b = await branch('b');
    const admin = await staff('admin', 'admin');
    const tech = async (name, branch, extra = {}) => {
      const s = await staff(name, 'technician', extra);
      const p = await prisma.technician.create({ data: { staffId: s.id, branchId: branch.id, managerId: branch.manager.id, skills: ['installation', 'repair'], assignedAreaIds: [branch.area.id], maxJobsPerDay: 3, cnic: '12345-1234567-1', address: 'Fixture private address' } }); techIds.push(p.id); return { ...p, staff: s };
    };
    const t1 = await tech('techa', a, { mustChangePassword: true, temporaryPasswordExpiresAt: new Date(Date.now() + 86400000) });
    const t2 = await tech('techb', b);
    const makeJob = async (branch, data = {}) => {
      const job = await prisma.technicianJob.create({ data: { jobNumber: key + '-' + jobIds.length, customerId: 900000000, branchId: branch.id, areaId: branch.area.id, jobType: 'repair', status: 'queued', scheduledAt: new Date(fixed.getTime() - 1000), ...data } }); jobIds.push(job.id); return job;
    };
    server = app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    const call = async (path, token, method = 'GET', data) => {
      const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
      return { status: response.status, data: await response.json() };
    };
    const login = async (s, pwd = password) => {
      const result = await call('/auth/login', null, 'POST', { email: s.email, password: pwd }); assert.equal(result.status, 200, JSON.stringify(result.data)); return result.data.accessToken;
    };
    let tok1 = await login(t1.staff); const tok2 = await login(t2.staff); const ma = await login(a.manager); const mb = await login(b.manager); const ad = await login(admin);
    assert.equal((await call('/technician-jobs', tok1)).status, 403, 'temporary login cannot access work');
    assert.equal((await call('/auth/change-password', tok1, 'POST', { currentPassword: password, password: password + 'New', confirmPassword: password + 'New' })).status, 200);
    assert.equal((await call('/technician-jobs', tok1)).status, 401, 'password change revokes prior session');
    tok1 = await login(t1.staff, password + 'New');
    const self = await call('/technician-jobs/me?staffId=' + t2.staffId, tok1);
    assert.equal(self.status, 200);
    assert.equal(self.data.staff.id, t1.staffId, 'query IDs cannot select another technician');
    assert.equal(self.data.branch.id, a.id);
    assert.equal(self.data.branch.location.name, a.name);
    assert.equal(self.data.manager.id, a.manager.id);
    assert.deepEqual(self.data.areas.map((area) => area.id), [a.area.id]);
    assert.equal(self.data.cnic, '12345-1234567-1');
    assert.equal(self.data.onLeave, false);
    assert.equal(self.data.staff.passwordHash, undefined);
    assert.equal(self.data.staff.temporaryPasswordExpiresAt, undefined);
    assert.equal((await call('/technician-jobs/me', tok2)).data.staff.id, t2.staffId);
    assert.equal((await call('/technician-jobs/me', ma)).status, 403);
    assert.equal((await call('/technician-jobs/me', null)).status, 401);
    assert.equal((await call('/technician-jobs/profiles/' + t2.id, tok1)).status, 403);

    assert.equal((await call('/technician-jobs/profiles/' + t1.id, mb)).status, 404);
    assert.equal((await call('/technician-jobs/profiles', tok1)).status, 403);
    const dir = await call('/technician-jobs/profiles', ma); assert.equal(dir.status, 200); assert.deepEqual(dir.data.people.map((p) => p.id), [t1.id]); assert.equal(dir.data.people[0].cnic, undefined);
    assert.equal((await call('/technician-jobs/profiles/' + t1.id, ma)).data.cnic, '12345-1234567-1');
    assert.equal((await call('/staff/' + t1.staffId, ad, 'PATCH', { status: 'disabled' })).status, 400, 'generic staff endpoint cannot bypass manager termination');
    assert.equal((await call('/technician-jobs/profiles/' + t1.id, ma, 'PATCH', { branchId: b.id, managerId: b.manager.id, skills: ['repair'], assignedAreaIds: [b.area.id], isAvailable: true, maxJobsPerDay: 3 })).status, 403);
    const outside = await makeJob(a); const afternoon = await dispatchJob(outside.id, undefined, undefined, undefined, new Date(pakistanDay() + 'T15:00:00+05:00')); assert.equal(afternoon.status, 'scheduled', 'assignments are allowed after the former 3pm cutoff');
    const assigned = await dispatchJob(outside.id, undefined, undefined, undefined, fixed); assert.equal(assigned.technicianId, t1.id); assert.equal(assigned.status, 'scheduled');
    for (const role of ['admin', 'super_admin']) {
      const observer = role === 'admin' ? ad : await login(await staff('superadmin', role));
      assert.equal((await call('/technician-jobs', observer)).status, 200, role + ' can read jobs');
      assert.equal((await call('/technician-jobs/' + outside.id, observer, 'PATCH', { status: 'cancelled', reason: 'Observer must not cancel' })).status, 403);
      assert.equal((await call('/technician-jobs/' + outside.id + '/reassign', observer, 'POST', { technicianId: t1.id, reason: 'Observer must not assign' })).status, 403);
      assert.equal((await call('/technician-jobs', observer, 'POST', {})).status, 403);
      assert.equal((await call('/technician-jobs/tickets/1/assign', observer, 'POST', {})).status, 403);
      assert.equal((await call('/technician-jobs/tickets/1/reply', observer, 'POST', { text: 'Observer reply' })).status, 403);
    }
    for (const path of ['/technician-jobs', '/technician-jobs/tickets/1/assign', '/technician-jobs/' + outside.id + '/reassign']) {
      const response = await call(path, ma, 'POST', { technicianId: t1.id, reason: 'Manual assignment disabled' });
      assert.equal(response.status, 403);
      assert.equal(response.data.message, 'Technician visits are assigned automatically.');
    }
    assert.equal((await call('/technician-jobs/' + outside.id, ma, 'PATCH', { status: 'in_progress' })).status, 403, 'manager cannot record technician progress');
    const cancelled = await makeJob(a, { technicianId: t1.id, status: 'scheduled' });
    assert.equal((await call('/technician-jobs/' + cancelled.id, ma, 'PATCH', { status: 'cancelled' })).status, 400);
    assert.equal((await call('/technician-jobs/' + cancelled.id, tok1, 'PATCH', { status: 'cancelled', reason: 'Technician must not cancel' })).status, 403);
    assert.equal((await call('/technician-jobs/' + cancelled.id, mb, 'PATCH', { status: 'cancelled', reason: 'Wrong branch manager' })).status, 404);
    assert.equal((await call('/technician-jobs/' + cancelled.id, ma, 'PATCH', { status: 'cancelled', reason: 'Customer requested a later visit' })).data.status, 'cancelled');
    const cancellation = await prisma.technicianJobEvent.findFirst({ where: { jobId: cancelled.id, action: 'cancelled' } });
    assert.equal(cancellation.actorId, a.manager.id);
    assert.equal(cancellation.detail.reason, 'Customer requested a later visit');
    assert.equal((await call('/technician-jobs/' + outside.id, tok2, 'PATCH', { status: 'in_progress' })).status, 404);
    assert.equal((await call('/technician-jobs/' + outside.id, tok1, 'PATCH', { status: 'in_progress' })).status, 200);
    const second = await makeJob(a, { technicianId: t1.id, status: 'scheduled' });
    assert.equal((await call('/technician-jobs/' + second.id, tok1, 'PATCH', { status: 'in_progress' })).status, 409, 'one active visit at a time');
    assert.equal((await call('/technician-jobs/' + outside.id, tok1, 'PATCH', { status: 'completed' })).status, 400, 'completion requires notes');
    assert.equal((await call('/technician-jobs/' + outside.id, tok1, 'PATCH', { status: 'completed', completionNote: 'Repair complete', equipment: 'Not an installation' })).status, 400);
    assert.equal((await call('/technician-jobs/' + outside.id, tok1, 'PATCH', { status: 'blocked', blocker: 'Customer absent today' })).status, 200);
    assert.equal((await call('/technician-jobs/' + outside.id, tok1, 'PATCH', { status: 'in_progress' })).status, 200);
    assert.equal((await call('/technician-jobs/' + outside.id, tok1, 'PATCH', { status: 'completed', completionNote: 'Replaced faulty connector' })).status, 200);
    const third = await makeJob(a, { technicianId: t1.id, status: 'completed', completedAt: fixed });
    const fourth = await makeJob(a); assert.equal((await dispatchJob(fourth.id, undefined, undefined, undefined, fixed)).status, 'scheduled', 'daily tasks are unlimited even after three jobs');
    await prisma.technicianJob.update({ where: { id: third.id }, data: { status: 'cancelled' } });
    assert.equal((await dispatchJob(fourth.id, undefined, undefined, undefined, fixed)).status, 'scheduled', 'existing assignment remains idempotent');
    await prisma.technicianJob.update({ where: { id: fourth.id }, data: { status: 'cancelled' } });
    const race1 = await makeJob(a); const race2 = await makeJob(a);
    const concurrent = await Promise.all([dispatchJob(race1.id, undefined, undefined, undefined, fixed), dispatchJob(race2.id, undefined, undefined, undefined, fixed)]);
    assert.equal(concurrent.filter((j) => j.status === 'scheduled').length, 2, 'both jobs can be assigned with no daily cap');
    const same = await makeJob(a); const repeated = await Promise.all([dispatchJob(same.id, undefined, undefined, undefined, fixed), dispatchJob(same.id, undefined, undefined, undefined, fixed)]);
    assert.equal(repeated[0].id, repeated[1].id); assert.equal(await prisma.technicianJobEvent.count({ where: { jobId: same.id, action: 'assigned' } }), 1, 'concurrent retries assign the same job only once');
    const chat = await call('/technician-jobs/profiles/' + t1.id + '/messages', tok1, 'POST', { text: 'Finished connector repair', jobId: outside.id }); assert.equal(chat.status, 201);
    assert.equal((await call('/technician-jobs/profiles/' + t1.id + '/messages', mb)).status, 404);
    assert.equal((await call('/technician-jobs/profiles/' + t1.id + '/messages', ad)).status, 403, 'private chat excludes admin');
    const msgs = await call('/technician-jobs/profiles/' + t1.id + '/messages', ma); assert.equal(msgs.status, 200); assert.ok(msgs.data[0].readAt);
    const today = pakistanDay();
    const leave = await call('/technician-jobs/leaves', tok1, 'POST', { startDate: today, endDate: today, reason: 'Medical appointment for fixture test' }); assert.equal(leave.status, 201);
    assert.equal((await call('/technician-jobs/leaves/' + leave.data.id + '/review', mb, 'POST', { status: 'approved' })).status, 404);
    assert.equal((await call('/technician-jobs/leaves/' + leave.data.id + '/review', ma, 'POST', { status: 'approved', response: 'Approved by reporting manager' })).status, 200);
    assert.equal((await prisma.technicianJob.findUnique({ where: { id: second.id } })).status, 'queued');
    assert.equal((await availableProfiles(prisma, ...dayInPakistan(now), a.id)).find((p) => p.id === t1.id).onLeave, true);
    assert.equal((await dispatchJob(second.id, undefined, undefined, undefined, fixed)).status, 'queued', 'approved leave blocks assignment');
    const reports = await call('/technician-jobs/reports', ma); assert.equal(reports.status, 200); assert.ok(reports.data.events.length > 0); assert.deepEqual(reports.data.people.map((p) => p.id), [t1.id]);
    const installation = await makeJob(a, { technicianId: t1.id, jobType: 'installation', connectionId: randomUUID(), status: 'in_progress' });
    assert.equal((await call('/technician-jobs/' + installation.id, tok1, 'PATCH', { status: 'completed', completionNote: 'Installed ONU and tested signal', equipment: 'Fixture ONU' })).data.status, 'awaiting_approval');
    assert.equal((await call('/technician-jobs/' + installation.id + '/installation-review', ad, 'POST', { decision: 'approved', reason: 'Looks correct' })).status, 403);
    assert.equal((await call('/technician-jobs/' + installation.id + '/installation-review', mb, 'POST', { decision: 'approved', reason: 'Looks correct' })).status, 404);
    assert.equal((await call('/technician-jobs/' + installation.id + '/installation-review', ma, 'POST', { decision: 'rejected', reason: 'Attach signal reading evidence' })).data.status, 'blocked');
    assert.equal((await call('/technician-jobs/profiles/' + t1.id + '/terminate', ad, 'POST', { reason: 'Fixture termination check', effectiveDate: today })).status, 403);
    assert.equal((await call('/technician-jobs/profiles/' + t1.id + '/terminate', mb, 'POST', { reason: 'Fixture termination check', effectiveDate: today })).status, 404);
    assert.equal((await call('/technician-jobs/profiles/' + t1.id + '/terminate', ma, 'POST', { reason: 'Fixture termination check', effectiveDate: today })).status, 200);
    assert.equal((await call('/technician-jobs', tok1)).status, 401, 'termination revokes existing access');
    assert.ok(await prisma.technicianJob.findUnique({ where: { id: outside.id } }), 'completed history remains');
    assert.ok(await prisma.technicianMessage.findUnique({ where: { id: chat.data.id } }), 'chat history remains');
    const raw = randomUUID();
    await prisma.staffUser.update({ where: { id: t2.staffId }, data: { passwordResetHash: createHash('sha256').update(raw.padEnd(43, 'x')).digest('hex'), passwordResetExpiresAt: new Date(Date.now() + 60000) } });
    const reset = { token: raw.padEnd(43, 'x'), password: password + 'Reset', confirmPassword: password + 'Reset' };
    assert.equal((await call('/auth/reset-password', null, 'POST', reset)).status, 200);
    assert.equal((await call('/auth/reset-password', null, 'POST', reset)).status, 400, 'reset tokens are single use');
    assert.equal((await call('/technician-jobs', tok2)).status, 401);
    assert.ok(await login(t2.staff, password + 'Reset'));
    const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5uoAAAAASUVORK5CYII=';
    const registrationInput = { name: 'Registered fixture technician', email: 'registered@' + key + '.invalid', phone: '03001234567', cnic: '12345-1234567-1', address: 'Fixture street number 1', emergencyContact: 'Fixture relative 03001234568', joinedAt: today, branchId: b.id, managerId: b.manager.id, skills: ['repair'], assignedAreaIds: [b.area.id], photo };
    for (const role of ['noc', 'finance', 'support']) {
      const response = await call('/staff', ad, 'POST', { name: 'Legacy role fixture', email: 'legacy@' + key + '.invalid', password, role });
      if (response.status === 201) staffIds.push(response.data.id);
      assert.equal(response.status, 400);
    }
    assert.equal((await call('/staff', ma, 'POST', { name: 'Manager fixture', email: 'manager@' + key + '.invalid', password, role: 'manager' })).status, 403);
    assert.equal((await call('/technician-jobs/profiles', ma, 'POST', registrationInput)).status, 403, 'manager cannot register for another branch');
    assert.equal((await call('/technician-jobs/profiles', mb, 'POST', { ...registrationInput, managerId: a.manager.id })).status, 403, 'manager cannot select another reporting manager');
    assert.equal((await call('/technician-jobs/profiles', mb, 'POST', { ...registrationInput, assignedAreaIds: [a.area.id] })).status, 400, 'coverage must be within the branch');

    const managed = await call('/technician-jobs/profiles', mb, 'POST', { ...registrationInput, email: 'manager-registered@' + key + '.invalid' });
    if (managed.status === 201) { staffIds.push(managed.data.id); techIds.push(managed.data.technicianId); }
    assert.equal(managed.status, 201, JSON.stringify(managed.data));
    assert.equal(managed.data.welcomeEmail.status, 'not_configured');
    assert.equal(managed.data.password, undefined);
    const managerDirectory = await call('/staff', mb);
    assert.equal(managerDirectory.status, 200);
    assert.ok(managerDirectory.data.some((row) => row.id === managed.data.id && row.technician.id === managed.data.technicianId));
    assert.ok(managerDirectory.data.every((row) => row.role === 'technician' && row.id !== t1.staffId));

    const registration = await call('/technician-jobs/profiles', ad, 'POST', registrationInput);
    assert.equal(registration.status, 201, JSON.stringify(registration.data)); staffIds.push(registration.data.id);
    const registered = await prisma.technician.findUnique({ where: { staffId: registration.data.id }, include: { staff: true } }); techIds.push(registered.id);
    assert.equal(registration.data.technicianId, registered.id);
    const savedRecord = await call('/technician-jobs/profiles/' + registered.id, ad);
    assert.equal(savedRecord.status, 200); assert.equal(savedRecord.data.cnic, '12345-1234567-1'); assert.equal(savedRecord.data.photo, photo);
    assert.equal(savedRecord.data.branchId, b.id); assert.equal(savedRecord.data.managerId, b.manager.id); assert.equal(savedRecord.data.address, 'Fixture street number 1');
    assert.match(registration.data.username, /^tech\./); assert.equal(registration.data.password, undefined); assert.equal(registration.data.passwordHash, undefined);
    assert.equal(registered.staff.mustChangePassword, true); assert.ok(registered.staff.temporaryPasswordExpiresAt > new Date()); assert.match(registered.staff.passwordHash, /^\$2/);
    assert.equal(registration.data.welcomeEmail.status, 'not_configured');
    assert.equal((await call('/technician-jobs/profiles/' + registered.id + '/email-access', ma, 'POST', {})).status, 404);
    assert.equal((await call('/technician-jobs/profiles/' + managed.data.technicianId + '/email-access', mb, 'POST', {})).status, 200);
    const access = await call('/technician-jobs/profiles/' + registered.id + '/email-access', ad, 'POST', {});
    assert.equal(access.status, 200); assert.equal(access.data.kind, 'temporary_password'); assert.equal(access.data.password, undefined);
    await prisma.staffUser.update({ where: { id: registered.staffId }, data: { mustChangePassword: false } });
    const recovery = await call('/technician-jobs/profiles/' + registered.id + '/email-access', ad, 'POST', {});
    assert.equal(recovery.status, 409); assert.match(recovery.data.message, /Forgot password/);
    assert.equal((await prisma.staffUser.findUnique({ where: { id: registered.staffId } })).passwordResetHash, null);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (techIds.length) {
      await prisma.technicianMessage.deleteMany({ where: { technicianId: { in: techIds } } });
      await prisma.technicianLeave.deleteMany({ where: { technicianId: { in: techIds } } });
    }
    if (jobIds.length) { await prisma.technicianJobEvent.deleteMany({ where: { jobId: { in: jobIds } } }); await prisma.technicianJob.deleteMany({ where: { id: { in: jobIds } } }); }
    if (techIds.length) await prisma.technician.deleteMany({ where: { id: { in: techIds } } });
    if (staffIds.length) { await prisma.auditLog.deleteMany({ where: { actorId: { in: staffIds } } }); await prisma.staffUser.deleteMany({ where: { id: { in: staffIds } } }); }
    if (areaIds.length) await prisma.area.deleteMany({ where: { id: { in: areaIds } } });
    if (branchIds.length) await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
    if (locationIds.length) await prisma.location.deleteMany({ where: { id: { in: locationIds } } });
    await prisma.$disconnect();
  }
});
