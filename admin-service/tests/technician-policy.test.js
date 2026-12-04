import test from 'node:test';
import assert from 'node:assert/strict';
import { assignmentWindow, rankTechnicians, technicianScope, jobScope } from '../src/modules/technicians/policy.js';
const at = (time) => new Date('2026-12-04T' + time + '+05:00');
test('assignment has no time-of-day restriction on a working day', () => {
  for (const time of ['00:00:00', '08:59:59', '09:00:00', '14:59:59', '15:00:00', '23:59:59']) {
    assert.equal(assignmentWindow({}, at(time)), null, time);
  }
});
test('working days and holidays still determine branch closure', () => {
  assert.ok(assignmentWindow({ holidays: ['2026-12-04'] }, at('10:00:00')));
  assert.ok(assignmentWindow({ workingDays: [1, 2, 3, 4] }, at('10:00:00')));
  assert.ok(assignmentWindow({}, new Date('2026-12-06T10:00:00+05:00')));
  assert.equal(assignmentWindow({ workingDays: [0] }, new Date('2026-12-06T10:00:00+05:00')), null);
  assert.ok(assignmentWindow({ holidays: ['2026-12-04'] }, at('23:59:59')));
  assert.ok(assignmentWindow({ workingDays: [1] }, at('00:00:00')));
});
test('eligibility excludes other branches, leave and inactive employment while keeping daily tasks unlimited', () => {
  const p = { id: 1, branchId: 2, maxJobsPerDay: 3, assignedAreaIds: [5], skills: ['repair'], _count: { jobs: 0 } };
  const profiles = [p, { ...p, id: 2, onLeave: true }, { ...p, id: 3, isAvailable: false }, { ...p, id: 4, employmentStatus: 'terminated' }, { ...p, id: 5, workload: 3 }, { ...p, id: 6, branchId: 3 }];
  assert.deepEqual(rankTechnicians(profiles, 5, 'repair', undefined, 2).map((x) => x.id), [1, 5]);
  assert.equal(rankTechnicians([{ ...p, maxJobsPerDay: 3, workload: 40 }], 5, 'repair').length, 1);
  assert.equal(rankTechnicians([{ ...p, skills: ['maintenance'] }], 5, 'repair').length, 1);
});
test('manager and technician query scopes are closed to other branches and identities', () => {
  assert.deepEqual(technicianScope({ role: 'manager', allowedBranchIds: [4] }), { branchId: { in: [4] } });
  assert.deepEqual(technicianScope({ role: 'manager' }), { branchId: { in: [] } });
  assert.deepEqual(jobScope({ role: 'technician', id: 9 }), { technician: { staffId: 9 } });
  assert.deepEqual(jobScope({ role: 'manager', allowedBranchIds: [4] }), { branchId: { in: [4] } });
  assert.deepEqual(technicianScope({ role: 'support' }), { id: -1 });
});
