import { hasStaffScope, staffCities, staffSessionInclude } from '../modules/auth/auth.service.js';
import { verifyStaffToken } from '../modules/auth/tokens.js';
import { prisma } from '../lib/prisma.js';

const dealerRoles = ['dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'];

export async function authenticate(req, res, next) {
  const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Authentication required' });
  let payload;
  try {
    payload = verifyStaffToken(token, 'access');
  } catch {
    return res.status(401).json({ message: 'Invalid or expired token' });
  }
  try {
    const session = await prisma.refreshToken.findFirst({
      where: { id: payload.sid, staffId: payload.sub, revokedAt: null, expiresAt: { gt: new Date() } },
      include: { staff: { include: staffSessionInclude } },
    });
    const staff = session?.staff;
    if (!staff || staff.status !== 'active') return res.status(401).json({ message: 'Account is unavailable' });
    req.user = {
      id: staff.id, username: staff.username, name: staff.name, email: staff.email, phone: staff.phone, employeeCode: staff.employeeCode, role: staff.role,
      dealerId: staff.dealerId, dealer: staff.dealer,
      allowedDealerIds: Array.isArray(staff.allowedDealerIds) ? staff.allowedDealerIds : [],
      allowedBranchIds: Array.isArray(staff.allowedBranchIds) ? staff.allowedBranchIds : [],
      cities: staffCities(staff),
      locations: staff.locations.map((x) => x.location),
      permissions: staff.permissions,
      mustChangePassword: staff.mustChangePassword,
    };
    if (!hasStaffScope(staff)) {
      return res.status(403).json({ message: 'Account requires an active scope assignment' });
    }
    if (staff.mustChangePassword && !['/change-password', '/me', '/auth/change-password', '/auth/me'].includes(req.path)) {
      return res.status(403).json({ message: 'Change your temporary password before using the portal', mustChangePassword: true });
    }
    next();
  } catch (error) {
    req.log?.error({ code: error.code }, 'Staff session lookup failed');
    res.status(503).json({ message: 'Sign-in service unavailable' });
  }
}

export const allowRoles = (...roles) => (req, res, next) => roles.includes(req.user.role)
  ? next()
  : res.status(403).json({ message: 'You do not have permission for this action' });

export function scopedCities(user) {
  return user.role === 'manager' ? user.cities : [];
}

const DEFAULT_PERMISSIONS = {
  dashboard: { read: ['super_admin', 'admin', 'manager', 'finance', 'noc', 'support', 'technician', 'dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'] },
  customers: {
    read: ['super_admin', 'admin', 'manager', 'finance', 'noc', 'dealer_owner', 'dealer_admin'],
    create: ['super_admin', 'admin', 'dealer_owner', 'dealer_admin'],
    update: ['super_admin', 'admin', 'dealer_owner', 'dealer_admin'],
    status: ['super_admin', 'admin', 'manager', 'noc', 'dealer_owner', 'dealer_admin'],
    delete: ['super_admin'],
  },
  feedback: {
    read: ['super_admin', 'admin', 'manager', 'support', 'support_staff'],
    update: ['super_admin', 'admin', 'manager', 'support'],
  },
  billing: {
    read: ['super_admin', 'admin', 'manager', 'finance', 'dealer_owner', 'dealer_admin', 'billing_staff', 'field_agent'],
    collect: ['super_admin', 'admin', 'finance', 'dealer_owner', 'dealer_admin', 'billing_staff', 'field_agent'],
    manage: ['super_admin', 'admin'],
  },
  billing_reports: { read: ['super_admin', 'admin', 'finance', 'dealer_owner'] },
  dealers: {
    read: ['super_admin', 'admin', 'finance', 'dealer_owner', 'dealer_admin'],
    manage: ['super_admin', 'admin'],
    verify_payment: ['super_admin', 'admin', 'finance'],
  },
  packages: { read: ['super_admin', 'admin', 'manager', 'finance'], manage: ['super_admin', 'admin'] },
  service_requests: { read: ['super_admin', 'admin', 'manager', 'support'], update: ['super_admin', 'admin', 'manager'] },
  staff: { read: ['super_admin', 'admin'], manage: ['super_admin', 'admin'], delete: ['super_admin'] },
  locations: { read: ['super_admin', 'admin'], manage: ['super_admin', 'admin'] },
  audit: { read: ['super_admin', 'admin'] },
  system_config: { read: ['super_admin'], update: ['super_admin'] },
  noc: { read: ['super_admin', 'admin', 'noc'], manage: ['super_admin', 'admin', 'noc'] },
  technician_jobs: { read: ['super_admin', 'admin', 'manager', 'technician'], manage: ['super_admin', 'admin', 'manager'] },
};

export function hasPermission(user, resource, action) {
  const override = user.permissions?.find((entry) => entry.resource === resource && entry.action === action);
  if (override) return override.isGranted;
  return Boolean(DEFAULT_PERMISSIONS[resource]?.[action]?.includes(user.role));
}

export const requirePermission = (resource, action) => (req, res, next) => hasPermission(req.user, resource, action)
  ? next()
  : res.status(403).json({ message: `Permission denied: ${resource}.${action}` });

export function scopedDealerIds(user) {
  if (dealerRoles.includes(user.role)) {
    return user.dealerId ? [user.dealerId] : [];
  }
  if (user.role === 'manager') return user.dealerId ? [user.dealerId] : [];
  return user.allowedDealerIds || [];
}

export function scopedBranchIds(user) {
  return user.role === 'manager' ? (user.allowedBranchIds || []).map(Number).filter(Boolean) : [];
}
