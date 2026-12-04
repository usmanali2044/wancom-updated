import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/async-handler.js';
import { authenticate } from '../../middleware/auth.js';
import { browserMode, clearBrowserSession, readBrowserSession, sendSession } from './browser-session.js';
import * as auth from './auth.service.js';
import bcrypt from 'bcrypt';
import crypto from 'node:crypto';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';
import { sendTechnicianMail } from '../../mail/technician-mail.js';

export const authRouter = Router();
authRouter.use(browserMode);

const loginSchema = z.object({ email: z.string().trim().min(3).max(160), password: z.string().min(6).max(512) });
const browserBody = z.object({ sessionId: z.number().int().positive().optional() });
const refreshBody = z.object({ refreshToken: z.string().max(2048) });

function signIn(portal) {
  return asyncHandler(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const session = await auth.login(body.email, body.password, portal, {
      ipAddress: req.ip,
      previousToken: req.browserSession ? readBrowserSession(req) : undefined,
    });
    sendSession(req, res, session);
  });
}

authRouter.post('/login', signIn('staff'));
authRouter.post('/dealer-login', signIn('dealer'));
authRouter.post('/refresh', asyncHandler(async (req, res) => {
  if (req.browserSession) {
    const { sessionId } = browserBody.parse(req.body ?? {});
    return sendSession(req, res, await auth.refresh(readBrowserSession(req), sessionId));
  }
  sendSession(req, res, await auth.refresh(refreshBody.parse(req.body).refreshToken));
}));
authRouter.post('/logout', asyncHandler(async (req, res) => {
  const accessToken = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (req.browserSession) {
    const { sessionId } = browserBody.required().parse(req.body);
    if (await auth.revokeBrowserSession(readBrowserSession(req), sessionId)) clearBrowserSession(req, res);
    return res.json(await auth.logout(undefined, accessToken));
  }
  res.json(await auth.logout(req.body?.refreshToken, accessToken));
}));
authRouter.get('/me', authenticate, (req, res) => res.json(req.user));
authRouter.post('/forgot-password', asyncHandler(async (req, res) => {
  const { email } = z.object({ email: z.string().trim().email().max(160) }).parse(req.body);
  const staff = await prisma.staffUser.findFirst({ where: { email: email.toLowerCase(), role: 'technician', status: 'active' } });
  if (staff) {
    const token = crypto.randomBytes(32).toString('base64url');
    await prisma.staffUser.update({ where: { id: staff.id }, data: { passwordResetHash: crypto.createHash('sha256').update(token).digest('hex'), passwordResetExpiresAt: new Date(Date.now() + 1800000) } });
    const url = new URL('/staff-password', env.STAFF_PORTAL_URL || env.ADMIN_PORTAL_ORIGIN.split(',')[0]); url.searchParams.set('token', token);
    await sendTechnicianMail(staff, { resetUrl: url.href }, req.log);
  }
  res.json({ message: 'If this is an active technician account, a password reset link has been emailed.' });
}));
const newPassword = z.string().min(8).max(72);
authRouter.post('/reset-password', asyncHandler(async (req, res) => {
  const body = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), password: newPassword, confirmPassword: newPassword }).parse(req.body);
  if (body.password !== body.confirmPassword) return res.status(400).json({ message: 'Passwords do not match' });
  const hash = crypto.createHash('sha256').update(body.token).digest('hex');
  const passwordHash = await bcrypt.hash(body.password, 10);
  await prisma.$transaction(async (tx) => {
    const staff = await tx.staffUser.findFirst({ where: { passwordResetHash: hash, passwordResetExpiresAt: { gt: new Date() }, status: 'active', role: 'technician' } });
    if (!staff) throw Object.assign(new Error('Reset link is invalid or expired. Request a new one.'), { status: 400 });
    const result = await tx.staffUser.updateMany({ where: { id: staff.id, passwordResetHash: hash }, data: { passwordHash, mustChangePassword: false, temporaryPasswordExpiresAt: null, passwordResetHash: null, passwordResetExpiresAt: null } });
    if (!result.count) throw Object.assign(new Error('Reset link was already used'), { status: 409 });
    await tx.refreshToken.updateMany({ where: { staffId: staff.id, revokedAt: null }, data: { revokedAt: new Date() } });
  });
  res.json({ ok: true });
}));
authRouter.post('/change-password', authenticate, asyncHandler(async (req, res) => {
  const body = z.object({ currentPassword: z.string().max(512), password: newPassword, confirmPassword: newPassword }).parse(req.body);
  if (body.password !== body.confirmPassword || body.password === body.currentPassword) return res.status(400).json({ message: 'Choose matching new passwords different from your current password' });
  const staff = await prisma.staffUser.findUnique({ where: { id: req.user.id } });
  if (!await bcrypt.compare(body.currentPassword, staff.passwordHash)) return res.status(400).json({ message: 'Current password is incorrect' });
  const passwordHash = await bcrypt.hash(body.password, 10);
  await prisma.$transaction(async (tx) => {
    const changed = await tx.staffUser.updateMany({ where: { id: staff.id, passwordHash: staff.passwordHash }, data: { passwordHash, mustChangePassword: false, temporaryPasswordExpiresAt: null, passwordResetHash: null, passwordResetExpiresAt: null } });
    if (!changed.count) throw Object.assign(new Error('Password changed. Sign in again.'), { status: 409 });
    await tx.refreshToken.updateMany({ where: { staffId: staff.id, revokedAt: null }, data: { revokedAt: new Date() } });
  });
  res.json({ ok: true });
}));
authRouter.use((error, req, res, next) => {
  if (error instanceof z.ZodError || (error.status && error.status < 500)) return next(error);
  req.log?.error({ code: error.code }, 'Staff authentication request failed');
  res.status(503).json({ message: 'Sign-in service unavailable' });
});
