import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { signStaffToken, verifyStaffToken } from './tokens.js';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const publicStaff = (staff) => ({
  id: staff.id, username: staff.username, name: staff.name, email: staff.email, phone: staff.phone,
  employeeCode: staff.employeeCode, role: staff.role, status: staff.status,
  mustChangePassword: staff.mustChangePassword,
  dealerId: staff.dealerId, dealer: staff.dealer || null,
  allowedDealerIds: Array.isArray(staff.allowedDealerIds) ? staff.allowedDealerIds : [],
  allowedBranchIds: Array.isArray(staff.allowedBranchIds) ? staff.allowedBranchIds : [],
  locations: staff.locations?.map((x) => x.location) || [],
  permissions: staff.permissions || [],
});

export const staffSessionInclude = {
  technician: { select: { employmentStatus: true, terminationEffectiveDate: true } },
  locations: { include: { location: { include: { branch: { select: { id: true, city: true, isActive: true, dealerId: true } } } } } },
  permissions: true,
  dealer: true,
};

function newRefreshToken(staffId) {
  return signStaffToken({ sub: staffId, jti: crypto.randomUUID() }, 'refresh', `${env.REFRESH_TOKEN_DAYS}d`);
}

function sessionResponse(staff, sessionId, refreshToken) {
  const accessToken = signStaffToken({ sub: staff.id, sid: sessionId, role: staff.role }, 'access', env.ACCESS_TOKEN_TTL);
  return { accessToken, refreshToken, sessionId, staff: publicStaff(staff) };
}

async function issueTokens(staff, portal, { ipAddress, previousToken } = {}) {
  const refreshToken = newRefreshToken(staff.id);
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_DAYS * 86400000);
  const session = await prisma.$transaction(async (tx) => {
    if (previousToken) await tx.refreshToken.updateMany({
      where: { tokenHash: hashToken(previousToken), revokedAt: null }, data: { revokedAt: new Date() },
    });
    const created = await tx.refreshToken.create({ data: { staffId: staff.id, tokenHash: hashToken(refreshToken), expiresAt } });
    await tx.auditLog.create({ data: {
      actorId: staff.id, action: 'staff.signed_in', targetType: 'staff', targetId: String(staff.id),
      detail: { portal }, ipAddress,
    } });
    return created;
  });
  return sessionResponse(staff, session.id, refreshToken);
}

const dealerRoles = ['dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'];
const unavailablePassword = bcrypt.hashSync('wancom-disabled-account', 10);

export function staffCities(staff) {
  return [...new Set(staff.locations.filter(({ location }) => location.isActive).map(({ location }) => location.city || location.name))];
}

export function hasStaffScope(staff) {
  if (staff.role === 'technician' && staff.technician && (staff.technician.employmentStatus !== 'active' ||
      staff.technician.terminationEffectiveDate && staff.technician.terminationEffectiveDate.toISOString().slice(0, 10) <= new Date(Date.now() + 18000000).toISOString().slice(0, 10))) return false;
  if (staff.role === 'manager') {
    const assigned = staff.allowedBranchIds;
    const branchId = Array.isArray(assigned) && assigned.length === 1 ? Number(assigned[0]) : 0;
    if (staffCities(staff).length !== 1 || !Number.isSafeInteger(branchId) || branchId <= 0) return false;
    if (staff.dealerId) return true;
    const active = staff.locations.filter(({ location }) => location.isActive);
    const location = active[0]?.location;
    return active.length === 1 && location.branch?.id === branchId && location.branch.isActive &&
      location.branch.dealerId === null && location.branch.city === location.city;
  }
  return !dealerRoles.includes(staff.role) || Boolean(staff.dealerId);
}

export async function login(email, password, portal = 'staff', options) {
  const identity = email.trim().toLowerCase();
  const staff = await prisma.staffUser.findUnique({ where: { email: identity }, include: staffSessionInclude }) ??
    await prisma.staffUser.findUnique({ where: { username: identity }, include: staffSessionInclude });
  const matches = await bcrypt.compare(password, staff?.status === 'active' ? staff.passwordHash : unavailablePassword);
  if (!staff || staff.status !== 'active' || !matches) {
    const error = new Error('Invalid username/email or password'); error.status = 401; throw error;
  }
  const isDealerUser = dealerRoles.includes(staff.role);
  if (portal === 'dealer' && !isDealerUser) {
    const error = new Error('Use the staff portal for this account'); error.status = 403; throw error;
  }
  if (portal !== 'dealer' && isDealerUser) {
    const error = new Error('Dealer accounts must sign in through the Dealer Portal'); error.status = 403; throw error;
  }
  if (!hasStaffScope(staff)) throw Object.assign(new Error('Account requires an active scope assignment'), { status: 403 });
  if (staff.mustChangePassword && staff.temporaryPasswordExpiresAt && staff.temporaryPasswordExpiresAt <= new Date()) {
    throw Object.assign(new Error('Temporary password expired. Use Forgot password to request a reset link.'), { status: 403 });
  }
  return issueTokens(staff, portal, options);
}

export async function refresh(refreshToken, sessionId) {
  let payload;
  try {
    payload = verifyStaffToken(refreshToken, 'refresh');
  } catch {
    throw Object.assign(new Error('Invalid refresh token'), { status: 401 });
  }

  const tokenHash = hashToken(refreshToken);
  const now = new Date();
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { staff: { include: staffSessionInclude } },
  });
  if (!stored || stored.staffId !== payload.sub || (sessionId !== undefined && stored.id !== sessionId) ||
      stored.staff.status !== 'active' || !hasStaffScope(stored.staff)) {
    throw Object.assign(new Error('Refresh token is unavailable'), { status: 401 });
  }

  const replacement = newRefreshToken(stored.staffId);
  const rotated = await prisma.refreshToken.updateMany({
    where: { id: stored.id, tokenHash, revokedAt: null, expiresAt: { gt: now } },
    data: { tokenHash: hashToken(replacement) },
  });
  if (!rotated.count) throw Object.assign(new Error('Refresh token is unavailable'), { status: 401 });
  return sessionResponse(stored.staff, stored.id, replacement);
}

export async function revokeBrowserSession(refreshToken, sessionId) {
  if (!refreshToken) return false;
  const result = await prisma.refreshToken.updateMany({
    where: { id: sessionId, tokenHash: hashToken(refreshToken) },
    data: { revokedAt: new Date() },
  });
  return result.count > 0;
}

export async function logout(refreshToken, accessToken) {
  let access;
  try {
    if (accessToken) access = verifyStaffToken(accessToken, 'access');
  } catch {
    // An expired or invalid access token can still be accompanied by a valid refresh token.
  }
  if (access) {
    await prisma.refreshToken.updateMany({
      where: { id: access.sid, staffId: access.sub, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  }
  if (typeof refreshToken === 'string' && refreshToken) {
    await prisma.refreshToken.updateMany({ where: { tokenHash: hashToken(refreshToken), revokedAt: null }, data: { revokedAt: new Date() } });
  }
  return { ok: true };
}
