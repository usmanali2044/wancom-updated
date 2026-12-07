import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { managerWelcomeEmail } from './manager-welcome-template.js';

function createWelcomeSender(role, { config = env, transportFactory = nodemailer.createTransport } = {}) {
  const templateRole = role === 'dealer_owner' ? 'dealer' : role;
  let transport;
  return async function sendWelcome(staff, password, logger) {
    if (staff.role !== role || staff.status !== 'active') return { status: 'not_applicable' };
    if (!config.MAIL_USER || !config.MAIL_PASS) return { status: 'not_configured' };
    try {
      transport ??= transportFactory({
        host: config.MAIL_HOST, port: config.MAIL_PORT, secure: config.MAIL_PORT === 465,
        requireTLS: config.MAIL_PORT !== 465,
        auth: { user: config.MAIL_USER, pass: config.MAIL_PASS },
        connectionTimeout: 7000, greetingTimeout: 7000, socketTimeout: 10000,
      });
      const message = managerWelcomeEmail({
        name: staff.name, username: staff.username, email: staff.email, password,
        location: role === 'manager' ? staff.locations.map(({ location }) => `${location.name} · ${location.city}`).join(', ') : staff.businessName,
        role: templateRole,
        portalUrl: config.STAFF_PORTAL_URL || config.ADMIN_PORTAL_ORIGIN.split(',')[0].trim(),
      });
      const sent = await transport.sendMail({
        from: config.MAIL_FROM || config.MAIL_USER, to: staff.email,
        ...message, disableFileAccess: true, disableUrlAccess: true,
      });
      const accepted = sent.accepted?.some((address) => (typeof address === 'string' ? address : address.address)?.toLowerCase() === staff.email.toLowerCase());
      return { status: accepted ? 'sent' : 'failed' };
    } catch (error) {
      // SMTP errors may contain provider responses; log only a safe failure code.
      logger?.warn({ code: error.code || 'MAIL_FAILED', staffId: staff.id }, 'Account welcome email was not sent');
      return { status: 'failed' };
    }
  };
}

export const createManagerWelcomeSender = (options) => createWelcomeSender('manager', options);
export const createDealerWelcomeSender = (options) => createWelcomeSender('dealer_owner', options);
export const createAdminWelcomeSender = (options) => createWelcomeSender('admin', options);
export const sendAdminWelcome = createAdminWelcomeSender();
export const sendDealerWelcome = createDealerWelcomeSender();
export const sendManagerWelcome = createManagerWelcomeSender();
