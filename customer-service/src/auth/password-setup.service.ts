import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'node:crypto';
import { hasDeliveryAddress, MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';

const lifetimeMs = 24 * 60 * 60 * 1000;
const resendDelayMs = 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class PasswordSetupService {
  constructor(private readonly db: PrismaService, private readonly mail: MailService, private readonly config: ConfigService) {}

  async send(customerId: number) {
    const publicUrl = this.config.get<string>('PASSWORD_SETUP_PUBLIC_URL');
    let link: URL;
    try {
      link = new URL('/set-password', publicUrl);
      if (link.protocol !== 'https:' && !(link.protocol === 'http:' && this.config.get('NODE_ENV') !== 'production' && ['localhost', '127.0.0.1'].includes(link.hostname))) {
        throw new Error();
      }
    } catch {
      throw new ServiceUnavailableException('The password setup website is not configured');
    }

    const token = randomBytes(32).toString('base64url');
    const tokenHash = digest(token);
    link.hash = token;
    const customer = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customerId} FOR UPDATE`;
      const row = await tx.customer.findUniqueOrThrow({
        where: { id: customerId }, select: { username: true, email: true, passwordHash: true },
      });
      if (row.passwordHash) throw new ConflictException('This customer already has an app password');
      if (!hasDeliveryAddress(row.email)) throw new BadRequestException('A valid customer email is required');
      const now = new Date();
      const previous = await tx.customerPasswordSetup.findUnique({ where: { customerId } });
      if (previous && now.getTime() - previous.issuedAt.getTime() < resendDelayMs) {
        throw new HttpException('Wait one minute before resending the setup email', HttpStatus.TOO_MANY_REQUESTS);
      }
      const data = { tokenHash, issuedAt: now, expiresAt: new Date(now.getTime() + lifetimeMs) };
      await tx.customerPasswordSetup.upsert({ where: { customerId }, create: { customerId, ...data }, update: data });
      return { username: row.username, email: row.email };
    });

    try {
      await this.mail.sendPasswordSetup(customer.email, customer.username, link.href);
      return true;
    } catch {
      await this.db.customerPasswordSetup.deleteMany({ where: { customerId, tokenHash } });
      return false;
    }
  }

  async complete(token: string, password: string, confirmPassword: string) {
    if (password !== confirmPassword) throw new BadRequestException('Passwords do not match');
    if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
      throw new BadRequestException('Use at least 8 characters and at most 72 UTF-8 bytes');
    }

    const invalidLink = () => new BadRequestException('This setup link is invalid, expired or already used. Ask staff for a new link or use Forgot Password in the app.');
    const tokenHash = digest(token);
    const invite = await this.db.customerPasswordSetup.findUnique({ where: { tokenHash } });
    if (!invite || invite.expiresAt <= new Date()) throw invalidLink();
    const passwordHash = await bcrypt.hash(password, 12);
    const username = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${invite.customerId} FOR UPDATE`;
      const customer = await tx.customer.findUnique({
        where: { id: invite.customerId },
        select: { username: true, passwordHash: true, radiusProfile: { select: { passwordHash: true } } },
      });
      if (!customer || customer.passwordHash) throw invalidLink();
      if (customer.radiusProfile && await bcrypt.compare(password, customer.radiusProfile.passwordHash)) {
        throw new BadRequestException('Choose a password different from your PPPoE password');
      }
      const consumed = await tx.customerPasswordSetup.deleteMany({
        where: { customerId: invite.customerId, tokenHash, expiresAt: { gt: new Date() } },
      });
      if (!consumed.count) throw invalidLink();
      await tx.customer.update({ where: { id: invite.customerId }, data: { passwordHash } });
      await tx.passwordResetToken.updateMany({ where: { customerId: invite.customerId, used: false }, data: { used: true } });
      await tx.customerHistory.create({
        data: { customerId: invite.customerId, action: 'updated', detail: { field: 'password_setup' } },
      });
      return customer.username;
    });
    return { ok: true, username };
  }
}
