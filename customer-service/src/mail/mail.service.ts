import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

export function hasDeliveryAddress(email: string | null | undefined): email is string {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email?.trim() ?? '');
}

@Injectable()
export class MailService {
  private readonly log = new Logger(MailService.name);
  private transporter: nodemailer.Transporter;

  constructor(private readonly config: ConfigService) {
    const port = Number(this.config.get('MAIL_PORT', 587));
    this.transporter = nodemailer.createTransport({
      host: this.config.get('MAIL_HOST', 'smtp.gmail.com'),
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      connectionTimeout: 7000,
      greetingTimeout: 7000,
      socketTimeout: 10000,
      auth: {
        user: this.config.get('MAIL_USER'),
        pass: this.config.get('MAIL_PASS'),
      },
    });
  }

  async send(to: string, subject: string, html: string, text?: string, messageId?: string) {
    const from = this.config.get('MAIL_FROM') || this.config.get('MAIL_USER');
    try {
      const info = await this.transporter.sendMail({ from, to, subject, html, text, messageId });
      this.log.log(`Mail sent to ${to}: ${info.messageId}`);
      return info;
    } catch (e: any) {
      this.log.error(`Mail failed to ${to}: ${e?.message}`);
      throw e;
    }
  }

  sendPackageRetirement(to: string, packageName: string, noticeId: number) {
    const safeName = packageName.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const stays = 'You can keep your current subscription and renew it as usual while you stay on this plan.';
    const changes = 'If you upgrade or downgrade to another plan, this package will no longer be available to switch back to.';
    return this.send(to, 'WANCOM — Update to your internet package',
      `<!doctype html><html lang="en"><body style="margin:0;background:#f3f5ed;font-family:Arial,sans-serif;color:#15362d">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px"><tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #d5dfd4;border-radius:16px;overflow:hidden">
        <tr><td style="padding:22px 28px;background:#15362d;color:#fff;font-size:21px;font-weight:700">WANCOM</td></tr>
        <tr><td style="padding:26px 28px;line-height:1.55">
          <h1 style="margin:0 0 12px;font-size:26px;line-height:1.2">You can keep your internet package</h1>
          <p>WANCOM has retired <strong>${safeName}</strong> from the package catalogue. It is now closed to new subscriptions.</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf4e9;border-radius:10px"><tr>
            <td style="padding:16px"><strong>Your current subscription</strong><br>${stays}</td>
          </tr></table>
          <p><strong>If you change plans</strong><br>${changes}</p>
          <p style="margin-bottom:0">Your current subscription requires no action.</p>
        </td></tr>
      </table></td></tr></table></body></html>`,
      `${packageName} is closed to new subscriptions.\n\n${stays}\n\n${changes}\n\nYour current subscription requires no action.`,
      `<package-retirement-${noticeId}@wancom-notices.local>`,
    );
  }

  async sendConnectionReceipt(to: string, reference: string) {
    const subject = 'WANCOM — Application received';
    const message = 'Your branch will review your application and contact you about the next steps.';
    return this.send(to, subject,
      `<!doctype html><html lang="en"><body style="margin:0;background:#f3f5ed;font-family:Arial,sans-serif;color:#15362d">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px"><tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #d5dfd4;border-radius:16px;overflow:hidden">
        <tr><td style="padding:22px 28px;background:#15362d;color:#ffffff;font-size:21px;font-weight:700">WANCOM</td></tr>
        <tr><td style="padding:26px 28px">
          <h1 style="margin:0 0 12px;font-size:26px">Application received</h1>
          <p style="line-height:1.55">${message}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf4e9;border-radius:10px"><tr>
            <td style="padding:16px;line-height:1.6"><strong>Status</strong> · Pending branch review<br>
              <strong>Application reference</strong><br><span style="font-family:monospace;word-break:break-all">${reference}</span>
            </td></tr></table>
          <p style="margin-bottom:0;line-height:1.55">Keep this reference if you contact WANCOM about your application.</p>
        </td></tr>
      </table></td></tr></table></body></html>`,
      `Application received\nStatus: Pending branch review\nReference: ${reference}\n\n${message}`,
    );
  }

  sendPasswordSetup(to: string, username: string, link: string) {
    const text = `Your WANCOM installation is complete.\n\nApp username: ${username}\nCreate your password: ${link}\n\nThis link expires in 24 hours and can be used once. After saving, sign in to the WANCOM app with your username and password.`;
    const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
    const html = `<h1>Welcome to WANCOM</h1><p>Your installation is complete.</p>
      <p>App username <strong>${escape(username)}</strong></p>
      <p><a href="${escape(link)}">Create your password</a></p>
      <p>This link expires in 24 hours and can be used once. After saving, sign in to the WANCOM app with your username and password.</p>`;
    return this.send(to, 'Welcome to WANCOM — Create your app password', html, text);
  }

  async sendPasswordReset(to: string, username: string, code: string) {
    return this.send(
      to,
      'WANCOM — Password reset code',
      `<div style="font-family:Arial,sans-serif;max-width:480px">
        <h2 style="color:#12A36A">WANCOM</h2>
        <p>Hello <b>${username}</b>,</p>
        <p>Your password reset code is:</p>
        <p style="font-size:28px;font-weight:bold;letter-spacing:4px">${code}</p>
        <p>This code expires in 15 minutes. If you did not request it, ignore this email.</p>
      </div>`,
    );
  }

  async sendUsernameReminder(to: string, usernames: string[]) {
    const list = usernames.map((u) => `<li><b>${u}</b></li>`).join('');
    return this.send(
      to,
      'WANCOM — Your username',
      `<div style="font-family:Arial,sans-serif;max-width:480px">
        <h2 style="color:#12A36A">WANCOM</h2>
        <p>You requested your username for this email.</p>
        <ul>${list}</ul>
        <p>Use this username with your password on the WANCOM Customer app.</p>
      </div>`,
    );
  }
}
