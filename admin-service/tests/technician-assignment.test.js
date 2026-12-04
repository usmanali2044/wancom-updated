import assert from 'node:assert/strict';
import test from 'node:test';
import { dayInPakistan, rankTechnicians } from '../src/modules/technicians/assignment.js';

const profile = (id, jobs, extra = {}) => ({ id, _count: { jobs }, maxJobsPerDay: 3, skills: ['repair'], assignedAreaIds: [5], ...extra });

test('assignment requires skill and coverage then compares load without a daily task cap', () => {
  const candidates = [
    profile(1, 3), profile(2, 0, { assignedAreaIds: [4] }), profile(3, 0, { skills: ['installation'] }),
    profile(4, 1), profile(6, 0), profile(5, 0),
  ];
  assert.deepEqual(rankTechnicians(candidates, 5, 'repair').map((it) => it.id), [5, 6, 4, 1]);
  assert.deepEqual(rankTechnicians(candidates, 5, 'repair', 4).map((it) => it.id), [4]);
  assert.deepEqual(rankTechnicians(candidates, null, 'repair'), []);
});

test('daily capacity rolls over at midnight in Pakistan', () => {
  assert.deepEqual(dayInPakistan(new Date('2026-12-02T20:00:00Z')).map((date) => date.toISOString()),
    ['2026-12-02T19:00:00.000Z', '2026-12-03T19:00:00.000Z']);
});
