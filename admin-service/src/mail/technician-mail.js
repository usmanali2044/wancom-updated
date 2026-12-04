import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function technicianEmail({ name, username, password, resetUrl, portalUrl }) {
  const portal = new URL('/login', portalUrl || env.STAFF_PORTAL_URL || env.ADMIN_PORTAL_ORIGIN.split(',')[0]);
  const subject = resetUrl ? 'WANCOM — Reset your staff password' : 'Welcome to WANCOM — Technician portal access';
  const message = resetUrl ? 'Use the link below within 30 minutes to choose a new password. This link works once.' : 'Your technician account is ready. Your temporary password expires in 48 hours. You must change it when you first sign in.';
  const credentials = resetUrl ? `Username: ${username}\n` : `Username: ${username}\nTemporary password: ${password}\n`;
  const url = resetUrl || portal.href;
  return { subject, text: `Hello ${name},\n\n${message}\n\n${credentials}\n${url}\n\nWANCOM Support`,
    html: `<!doctype html><html><body style="margin:0;background:#f1f5f2;font-family:Arial,sans-serif;color:#193b30"><table role="presentation" width="100%"><tr><td align="center" style="padding:32px 12px"><table role="presentation" style="width:100%;max-width:600px;background:white;border:1px solid #dce7df;border-radius:12px"><tr><td style="padding:26px;background:#123f32;color:white;font-size:24px;font-weight:bold">WANCOM <span style="display:block;font-size:12px;margin-top:8px">TECHNICIAN PORTAL</span></td></tr><tr><td style="padding:32px"><h1 style="font-size:26px">Hello ${esc(name)},</h1><p style="line-height:1.7">${message}</p>${resetUrl ? `<p>Username: <strong>${esc(username)}</strong></p>` : `<div style="padding:20px;background:#f1f7f3;margin:24px 0"><p>Username<br><strong>${esc(username)}</strong></p><p>Temporary password<br><strong style="font-family:monospace">${esc(password)}</strong></p></div>`}<a href="${esc(url)}" style="display:inline-block;padding:16px 22px;background:#176447;color:white;border-radius:7px;text-decoration:none">${resetUrl ? 'Reset password' : 'Open technician portal'}</a><p style="font-size:13px;line-height:1.7;margin-top:26px">Keep your login details private. If you did not expect this email, contact WANCOM support.</p></td></tr></table></td></tr></table></body></html>` };
}
export function createTechnicianMailSender({ config = env, transportFactory = nodemailer.createTransport } = {}) {
let transport;
return async function sendTechnicianMail(staff, options, logger) {
  if (!config.MAIL_USER || !config.MAIL_PASS) return { status: 'not_configured' };
  try {
    transport ??= transportFactory({ host: config.MAIL_HOST, port: config.MAIL_PORT, secure: config.MAIL_PORT === 465, requireTLS: config.MAIL_PORT !== 465,
      auth: { user: config.MAIL_USER, pass: config.MAIL_PASS }, connectionTimeout: 7000, greetingTimeout: 7000, socketTimeout: 10000 });
    const result = await transport.sendMail({ from: config.MAIL_FROM || config.MAIL_USER, to: staff.email,
      ...technicianEmail({ name: staff.name, username: staff.username, portalUrl: config.STAFF_PORTAL_URL || config.ADMIN_PORTAL_ORIGIN?.split(',')[0], ...options }), disableFileAccess: true, disableUrlAccess: true });
    return { status: result.accepted?.some((x) => String(x.address || x).toLowerCase() === staff.email.toLowerCase()) ? 'sent' : 'failed' };
  } catch (error) { logger?.warn({ code: error.code || 'MAIL_FAILED', staffId: staff.id }, 'Technician email failed'); return { status: 'failed' }; }
};
}
export const sendTechnicianMail = createTechnicianMailSender();
