import test from 'node:test';
import assert from 'node:assert/strict';
import { isWancomOperator, resolveWancomAssignment, wancomOnboardingOptions, wancomCustomerAssignment } from '../src/modules/customers/wancom-onboarding.js';
const branch = { id: 7, name: 'WANCOM branch', city: 'Rawalpindi', locationId: 11, location: { city: 'Rawalpindi' } };
const manager = { id: 2, name: 'WANCOM manager', username: 'manager.fixture', allowedBranchIds: [7], locations: [{ locationId: 11, location: { isActive: true, city: 'Rawalpindi' } }] };
const area = { id: 3, name: 'WANCOM sector', branchId: 7, city: 'Rawalpindi' };
const body = { fullName: 'Fixture customer', password: 'Fixture!Password', email: 'customer@example.test', phone: '03001234567', cnic: '12345-1234567-1', address: '123 Fixture Street', packageId: 1, managerId: 2, areaId: 3 };
function fixture({ selectedManager = manager, selectedArea = area, people = [manager], areas = [area] } = {}) {
  return {
    branch: { findMany: async ({ where }) => { assert.equal(where.dealerId, null); return [branch]; }, findFirst: async () => branch },
    staffUser: { findMany: async ({ where }) => { assert.equal(where.dealerId, null); return people; }, findFirst: async ({ where }) => { assert.equal(where.dealerId, null); assert.equal(where.status, 'active'); return selectedManager; } },
    area: { findMany: async ({ where }) => { assert.equal(where.dealerId, null); assert.equal(where.isActive, true); return areas; }, findFirst: async ({ where }) => { assert.equal(where.dealerId, null); assert.equal(where.branchId, 7); return selectedArea; } },
  };
}
test('WANCOM options load manager areas directly without a dealer relationship', async () => {
  const result = await wancomOnboardingOptions(fixture(), [{ id: 1, name: '10 Mbps', downloadKbps: 10240, pricePkr: 1500, isActive: true }]);
  assert.deepEqual(result.cities, ['Rawalpindi']); assert.equal(result.managers[0].branchId, 7); assert.deepEqual(result.managers[0].areas, [area]);
  assert.equal(result.dealers, undefined); assert.equal(result.managers[0].dealerId, undefined); assert.equal(result.packages[0].downloadMbps, 10);
});
test('managers remain visible with zero coverage so the UI can explain the missing setup', async () => {
  const result = await wancomOnboardingOptions(fixture({ areas: [] }), []);
  assert.equal(result.managers.length, 1); assert.deepEqual(result.managers[0].areas, []);
});
test('invalid branch or location scope is not offered for WANCOM onboarding', async () => {
  const result = await wancomOnboardingOptions(fixture({ people: [{ ...manager, allowedBranchIds: [] }, { ...manager, id: 4, locations: [{ locationId: 99, location: { isActive: true } }] }] }), []);
  assert.deepEqual(result.managers, []);
});
test('WANCOM creation derives city and branch, uses a null dealer, and drops network inputs', async () => {
  const resolved = await resolveWancomAssignment({ ...body, city: 'Karachi', branchId: 88, status: 'active', expiresAt: '2030-01-01', nasIp: '192.0.2.1', framedIp: '192.0.2.2', onu: 'unexpected' }, fixture());
  assert.equal(resolved.city, 'Rawalpindi'); assert.equal(resolved.branchId, 7); assert.equal(resolved.areaId, 3); assert.equal(resolved.dealerId, null); assert.equal(resolved.managerName, manager.name);
  for (const key of ['status', 'password', 'expiresAt', 'nasIp', 'framedIp', 'onu']) assert.equal(resolved[key], undefined);
});
test('WANCOM customer creation rejects a dealer ID and an inactive/dealer manager', async () => {
  await assert.rejects(resolveWancomAssignment({ ...body, dealerId: 5 }, fixture()));
  await assert.rejects(resolveWancomAssignment(body, fixture({ selectedManager: null })), /active WANCOM/);
});
test('WANCOM customer creation rejects another branch area and incomplete manager scope', async () => {
  await assert.rejects(resolveWancomAssignment(body, fixture({ selectedArea: null })), /coverage area/);
  await assert.rejects(resolveWancomAssignment(body, fixture({ selectedManager: { ...manager, allowedBranchIds: [] } })), /one active WANCOM branch/);
});
test('customer details resolve the WANCOM branch, area and manager without dealer lookups', async () => {
  const db = fixture({ people: [{ ...manager, status: 'active' }] });
  const result = await wancomCustomerAssignment({ branchId: 7, areaId: 3, city: 'Rawalpindi', history: [{ action: 'created', detail: { managerId: 2 } }] }, db);
  assert.equal(result.branch.name, branch.name); assert.equal(result.area.name, area.name); assert.equal(result.manager.id, 2);
});
test('WANCOM and dealer operator ownership are distinct', () => {
  assert.equal(isWancomOperator({ role: 'super_admin' }), true); assert.equal(isWancomOperator({ role: 'admin' }), true);
  assert.equal(isWancomOperator({ role: 'manager', dealerId: null }), true); assert.equal(isWancomOperator({ role: 'manager', dealerId: 5 }), false);
  assert.equal(isWancomOperator({ role: 'dealer_owner', dealerId: 5 }), false);
});

test('admin application phone requires 11 ASCII digits and a local mobile prefix', async () => {
  for (const phone of ['0300123456', '030012345678', '03001234a67', '+923001234567', '02101234567']) {
    await assert.rejects(resolveWancomAssignment({ ...body, phone }, fixture()), /11-digit mobile number/);
  }
  const result = await resolveWancomAssignment(body, fixture());
  assert.equal(result.phone, body.phone);
  assert.equal(result.areaName, area.name);
  assert.equal(result.latitude, null);
  assert.equal(result.longitude, null);
});
