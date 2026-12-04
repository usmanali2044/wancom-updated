export const activeJobStates = ['scheduled', 'in_progress', 'blocked', 'awaiting_approval', 'approving'];
export const skillTypes = ['installation', 'repair'];
export const pakistanDay = (now = new Date()) => new Date(now.getTime() + 18000000).toISOString().slice(0, 10);
export function dayInPakistan(now = new Date()) {
  const start = new Date(pakistanDay(now) + 'T00:00:00+05:00');
  return [start, new Date(start.getTime() + 86400000)];
}
export function assignmentWindow(branch = {}, now = new Date()) {
  const local = new Date(now.getTime() + 18000000);
  const workingDays = Array.isArray(branch.workingDays) ? branch.workingDays : [1, 2, 3, 4, 5, 6];
  if (!workingDays.includes(local.getUTCDay()) || branch.holidays?.includes(pakistanDay(now))) return 'Branch is closed today';
  return null;
}
export function rankTechnicians(profiles, areaId, skill, selectedId, branchId) {
  if (!areaId) return [];
  const required = skill === 'maintenance' ? 'repair' : skill;
  return profiles.filter((p) => (!selectedId || p.id === selectedId)
    && (!branchId || p.branchId === branchId)
    && p.isAvailable !== false && (!p.employmentStatus || p.employmentStatus === 'active')
    && !p.onLeave && p.assignedAreaIds?.includes(areaId)
    && (p.skills?.includes(required) || required === 'repair' && p.skills?.includes('maintenance')))
    .sort((a, b) => (a.workload ?? a._count.jobs) - (b.workload ?? b._count.jobs) || a.id - b.id);
}
export function technicianScope(user) {
  if (['super_admin', 'admin'].includes(user.role)) return {};
  if (user.role === 'manager') return { branchId: { in: user.allowedBranchIds || [] } };
  if (user.role === 'technician') return { staffId: user.id };
  return { id: -1 };
}
export function jobScope(user) {
  if (['super_admin', 'admin'].includes(user.role)) return {};
  if (user.role === 'manager') return { branchId: { in: user.allowedBranchIds || [] } };
  return { technician: technicianScope(user) };
}
