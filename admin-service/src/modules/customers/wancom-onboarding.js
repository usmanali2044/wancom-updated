import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { mobileNumber } from '../../lib/phone.js';
export const isWancomOperator = (user) => ['super_admin', 'admin'].includes(user.role) || user.role === 'manager' && !user.dealerId;
const fail = (message) => Object.assign(new Error(message), { status: 400 });
const id = z.coerce.number().int().positive();
const input = z.object({
  fullName: z.string().trim().min(2).max(120), submissionKey: z.uuid().optional(),
  cnic: z.string().trim(), phone: mobileNumber, email: z.string().trim().email().max(120),
  address: z.string().trim().min(8).max(400),
  packageId: id, managerId: id, areaId: id, dealerId: z.null().optional(),
});
async function directBranches(db) {
  return db.branch.findMany({ where: { dealerId: null, isActive: true, location: { is: { isActive: true } } },
    select: { id: true, name: true, city: true, locationId: true, location: { select: { city: true } } }, orderBy: [{ city: 'asc' }, { name: 'asc' }] });
}
function managerBranch(manager, branches) {
  const ids = manager.allowedBranchIds;
  if (!Array.isArray(ids) || ids.length !== 1 || manager.locations.length !== 1) return null;
  return branches.find((b) => b.id === Number(ids[0]) && b.locationId === manager.locations[0].locationId
    && b.city === b.location?.city && manager.locations[0].location?.isActive) || null;
}
export async function wancomOnboardingOptions(db, packages) {
  const [branches, people, areas] = await Promise.all([
    directBranches(db),
    db.staffUser.findMany({ where: { role: 'manager', status: 'active', dealerId: null },
      select: { id: true, name: true, username: true, allowedBranchIds: true, locations: { include: { location: true } } }, orderBy: { name: 'asc' } }),
    db.area.findMany({ where: { dealerId: null, isActive: true, branch: { is: { dealerId: null, isActive: true } } }, select: { id: true, name: true, city: true, branchId: true }, orderBy: { name: 'asc' } }),
  ]);
  const managers = people.flatMap((m) => {
    const branch = managerBranch(m, branches); if (!branch) return [];
    return [{ id: m.id, name: m.name, username: m.username, branchId: branch.id, branchName: branch.name, city: branch.city,
      areas: areas.filter((a) => a.branchId === branch.id && (!a.city || a.city === branch.city)), label: `${m.name} · ${branch.name} · ${branch.city}` }];
  });
  return { ownership: 'wancom', cities: [...new Set(managers.map((m) => m.city))].sort(), managers,
    packages: packages.filter((p) => p.isActive !== false && !p.retiredAt).map((p) => ({ ...p, downloadMbps: Math.round(Number(p.downloadKbps || 0) / 1024), label: `${Math.round(Number(p.downloadKbps || 0) / 1024)} Mbps · ${p.name} · Rs ${p.pricePkr}/mo` })) };
}
export async function resolveWancomAssignment(raw, db) {
  const body = input.parse(raw);
  const [manager, branches] = await Promise.all([
    db.staffUser.findFirst({ where: { id: body.managerId, role: 'manager', status: 'active', dealerId: null }, include: { locations: { include: { location: true } } } }),
    directBranches(db),
  ]);
  if (!manager) throw fail('Select an active WANCOM branch manager');
  const branch = managerBranch(manager, branches);
  if (!branch) throw fail('Assign this manager to one active WANCOM branch and location first');
  const area = await db.area.findFirst({ where: { id: body.areaId, branchId: branch.id, dealerId: null, isActive: true } });
  if (!area || area.city && area.city !== branch.city) throw fail('Select an active coverage area belonging to this manager’s branch');
  return { ...body, submissionKey: body.submissionKey ?? randomUUID(), areaName: area.name, latitude: null, longitude: null, city: branch.city, dealerId: null, branchId: branch.id, areaId: area.id, managerName: manager.name, managerUsername: manager.username };
}
export async function wancomCustomerAssignment(customer, db) {
  const [branch, area, managers] = await Promise.all([
    customer.branchId ? db.branch.findFirst({ where: { id: customer.branchId, dealerId: null }, select: { id: true, name: true } }) : null,
    customer.areaId ? db.area.findFirst({ where: { id: customer.areaId, branchId: customer.branchId, dealerId: null }, select: { id: true, name: true } }) : null,
    db.staffUser.findMany({ where: { role: 'manager', dealerId: null }, select: { id: true, name: true, username: true, status: true, allowedBranchIds: true } }),
  ]);
  const candidates = managers.filter((m) => m.allowedBranchIds?.includes(customer.branchId));
  const created = customer.history?.find((h) => h.action === 'created')?.detail;
  const manager = candidates.find((m) => m.id === created?.managerId) || candidates.find((m) => m.status === 'active') || null;
  return { city: customer.city, branch, area, manager: manager ? { id: manager.id, name: manager.name, username: manager.username } : null };
}
