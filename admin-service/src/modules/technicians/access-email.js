import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import { prisma } from '../../lib/prisma.js';
import { sendTechnicianMail } from '../../mail/technician-mail.js';
export function createTechnicianAccessEmail({ database = prisma, sendMail = sendTechnicianMail, hashPassword = (value) => bcrypt.hash(value, 10) } = {}) {
  return async (person, logger) => {
    if (person.employmentStatus !== 'active' || person.staff.status !== 'active') throw Object.assign(new Error('Only active technicians can receive portal access emails'), { status: 409 });
    if (person.staff.mustChangePassword !== true) throw Object.assign(new Error('This technician has completed setup. They can use Forgot password on the staff sign-in page to reset their password themselves.'), { status: 409 });
    const password = 'Wc!' + randomBytes(15).toString('base64url');
    const passwordHash = await hashPassword(password);
    await database.$transaction(async (tx) => {
      const changed = await tx.staffUser.updateMany({ where: { id: person.staffId, role: 'technician', status: 'active', mustChangePassword: true },
        data: { passwordHash, temporaryPasswordExpiresAt: new Date(Date.now() + 172800000), passwordResetHash: null, passwordResetExpiresAt: null } });
      if (!changed.count) throw Object.assign(new Error('Technician access changed. Refresh the record and try again.'), { status: 409 });
      await tx.refreshToken.updateMany({ where: { staffId: person.staffId, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    return { kind: 'temporary_password', welcomeEmail: await sendMail(person.staff, { password }, logger) };
  };
}
export const emailTechnicianAccess = createTechnicianAccessEmail();
