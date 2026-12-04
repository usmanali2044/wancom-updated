import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { staffCreateSchema, staffUpdateSchema } from '../src/modules/staff/staff.schema.js';
import { createStaffRouter } from '../src/modules/staff/staff.routes.js';
import { errorHandler } from '../src/middleware/error-handler.js';

test('status-only PATCH leaves all omitted assignments absent', () => {
  for (const status of ['active', 'disabled']) assert.deepEqual(staffUpdateSchema.parse({ status }), { status });
  assert.deepEqual(staffUpdateSchema.parse({ name: 'Updated manager' }), { name: 'Updated manager' });
});

test('explicit assignment updates remain distinct from omitted assignments', () => {
  const input = { allowedBranchIds: [7], locationIds: [11] };
  assert.deepEqual(staffUpdateSchema.parse(input), input);
  assert.deepEqual(staffUpdateSchema.parse({ locationIds: [] }), { locationIds: [] });
});

test('creation still supplies assignment defaults and validates required account details', () => {
  const parsed = staffCreateSchema.parse({ name: 'New admin', email: 'admin@example.test', password: 'Fixture!Password', role: 'admin' });
  assert.deepEqual(parsed.allowedDealerIds, []);
  assert.deepEqual(parsed.allowedBranchIds, []);
  assert.deepEqual(parsed.locationIds, []);
  assert.equal(staffCreateSchema.safeParse({ status: 'active' }).success, false);
});

test('manager disable/enable API preserves scope, revokes sessions, and rejects invalid reassignment', async () => {
  // In-memory persistence mocks: no project accounts or database records are changed.
  let person = { id: 2, name: 'Fixture manager', role: 'manager', status: 'active', dealerId: null,
    allowedDealerIds: [5], allowedBranchIds: [7], locations: [{ location: { id: 11, name: 'Fixture branch' } }] };
  let branchActive = false;
  let revoked = false;
  const writes = [];
  const database = {
    staffUser: {
      findUnique: async () => person,
      update: async ({ data }) => {
        writes.push(data);
        if (data.refreshTokens?.updateMany) revoked = true;
        person = { ...person, ...Object.fromEntries(Object.entries(data).filter(([key, value]) => value !== undefined && !['refreshTokens', 'locations'].includes(key))) };
        return person;
      },
    },
    staffLocation: { findMany: async () => [{ locationId: 11 }] },
    branch: { findUnique: async () => ({ id: 7, city: 'Fixture city', isActive: branchActive, dealerId: null, locationId: 11 }) },
    location: { findUnique: async () => ({ id: 11, city: 'Fixture city', isActive: true }) },
    auditLog: { create: async () => ({ id: 1 }) },
  };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: 1, role: 'super_admin', permissions: [] }; next(); });
  app.use('/staff', createStaffRouter(database));
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const patch = async (body) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/staff/2`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      return { status: response.status, data: await response.json() };
    };
    const disabled = await patch({ status: 'disabled' });
    assert.equal(disabled.status, 200, 'disabling access must work even when the existing branch is inactive');
    assert.equal(disabled.data.status, 'disabled');
    assert.equal(revoked, true);
    assert.deepEqual(disabled.data.allowedBranchIds, [7]);
    assert.deepEqual(disabled.data.allowedDealerIds, [5]);
    assert.deepEqual(disabled.data.locations, [{ location: { id: 11, name: 'Fixture branch' } }]);
    assert.equal(writes[0].locations, undefined, 'status change must not recreate or clear location links');
    assert.equal(writes[0].allowedBranchIds, undefined);

    const invalidEnable = await patch({ status: 'active' });
    assert.equal(invalidEnable.status, 400);
    assert.equal(person.status, 'disabled');
    branchActive = true;
    const enabled = await patch({ status: 'active' });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.data.status, 'active');
    assert.deepEqual(enabled.data.allowedBranchIds, [7]);
    assert.equal(writes[1].locations, undefined);

    const invalidAssignment = await patch({ allowedBranchIds: [], locationIds: [] });
    assert.equal(invalidAssignment.status, 400);
    assert.match(invalidAssignment.data.message, /exactly one branch and one location/);
    assert.deepEqual(person.allowedBranchIds, [7]);
    assert.equal(writes.length, 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
