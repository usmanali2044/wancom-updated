import assert from 'node:assert/strict';
import test from 'node:test';
import { present, shareLabel, niceTicks } from './opsModel.js';

// Fixed fixture, expected answers worked out before the screen:
// base 100, expired 12 (12%), suspended 8 (8%), online 0 of 80 active.
// New lines 2+0+4+1+0+3+6 = 16. Prior window 4. Finished-day average 10/6.
// Karachi 12/60 expired. Packages 70 + 30.

const fixture = {
  total: 100, active: 80, expired: 12, suspended: 8, online: 0, openComplaints: 1,
  rangeDays: 7, rangeStart: '2026-11-02', previousStart: '2026-10-26',
  joined: [
    { date: '2026-11-02', count: 2 }, { date: '2026-11-04', count: 4 },
    { date: '2026-11-05', count: 1 }, { date: '2026-11-07', count: 3 },
    { date: '2026-11-08', count: 6 },
  ],
  joinedPrevious: [
    { date: '2026-10-26', count: 1 }, { date: '2026-10-27', count: 1 },
    { date: '2026-10-28', count: 1 }, { date: '2026-10-29', count: 1 },
  ],
  traffic: [{ date: '2026-11-08', downloadGb: 2.5, uploadGb: 0.4 }],
  byCity: [
    { city: 'Karachi', status: 'active', _count: { _all: 48 } },
    { city: 'Karachi', status: 'expired', _count: { _all: 12 } },
    { city: 'Islamabad', status: 'active', _count: { _all: 32 } },
    { city: 'Islamabad', status: 'suspended', _count: { _all: 8 } },
  ],
  onlineByCity: [],
  packages: [
    { id: 1, name: 'Fiber 30', total: 70, active: 60, expired: 8, suspended: 2, downloadMbps: 30, uploadMbps: 10, pricePkr: 3499, durationMonths: 1 },
    { id: 2, name: 'Fiber 50', total: 30, active: 20, expired: 4, suspended: 6, downloadMbps: 50, uploadMbps: 20, pricePkr: 5499, durationMonths: 1 },
  ],
  expiring: 4,
  complaints: { open: 1, inProgress: 0, closed: 2 },
  highFeedback: 0,
};

test('known totals agree across tiles, chart and lists', () => {
  const view = present(fixture);
  assert.equal(view.tiles.find((tile) => tile.id === 'online').value, 0);
  assert.equal(view.tiles.find((tile) => tile.id === 'online').problem, true);
  assert.equal(view.tiles.find((tile) => tile.id === 'expired').problem, true);
  assert.equal(view.tiles.find((tile) => tile.id === 'expired').baseline, '12% of base');
  assert.equal(view.tiles.find((tile) => tile.id === 'suspended').problem, true);
  assert.equal(view.joins.total, 16);
  assert.equal(view.joins.days.reduce((sum, day) => sum + day.count, 0), view.joins.total);
  assert.equal(view.joins.days[1].count, 0);
  assert.equal(view.joins.days.at(-1).partial, true);
  assert.equal(view.joins.busiest.count, 6);
  assert.equal(view.joins.busiest.date, '2026-11-08');
  assert.equal(view.joins.priorTotal, 4);
  assert.equal(view.joins.delta, 'prior 4');
  assert.equal(Math.round(view.joins.finishedAvg * 10) / 10, 1.7);
  assert.equal(view.traffic.down, 2.5);
  assert.equal(view.cityTotal, view.total);
  assert.equal(view.cityRows[0].city, 'Karachi');
  assert.equal(view.cityRows[0].problem, true);
  assert.equal(view.cityRows[1].problem, false);
  assert.equal(view.packageTotal, view.total);
  assert.equal(view.packages[0].share, '70%');
  assert.equal(view.packages[1].share, '30%');
  assert.equal(view.expiringProblem, true);
  assert.equal(view.rangeEnd, '2026-11-09');
});

test('a base under 20 does not shout, and tiny shares stay under 0.1%', () => {
  const view = present({ total: 4, active: 3, expired: 1, suspended: 0, online: 0, openComplaints: 1, expiring: 1 });
  assert.equal(view.tiles.every((tile) => tile.problem === false), true);
  assert.equal(view.expiringProblem, false);
  assert.equal(shareLabel(1, 10_000), '<0.1%');
  assert.deepEqual(niceTicks(0), [0]);
  assert.equal(niceTicks(17).at(-1) >= 17, true);
});

test('subscriber tiles exclude total feedback', () => {
  const view = present({ total: 10, active: 10, openComplaints: 4, highFeedback: 2 });
  assert.equal(view.tiles.some(({ id }) => id === 'feedback'), false);
  assert.equal(view.highFeedback, 2);
});
