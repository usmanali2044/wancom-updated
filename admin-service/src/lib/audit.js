import { prisma } from './prisma.js';

export function audit(req, action, targetType, targetId, detail, db = prisma) {
  return db.auditLog.create({ data: {
    actorId: req.user?.id || null,
    action,
    targetType,
    targetId: targetId == null ? null : String(targetId),
    detail: detail || undefined,
    ipAddress: req.ip,
  } });
}
