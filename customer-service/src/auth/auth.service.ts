import { decryptCnic } from '../privacy/cnic';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { MailService } from '../mail/mail.service';
import { customerJwtOptions } from './jwt-options';
import type { CustomerJwt } from './jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
  ) {}

  async login(username: string, password: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { username: username.trim().toLowerCase() },
      include: { package: true, activeDiscount: true },
    });
    if (!customer?.passwordHash) {
      throw new UnauthorizedException('Invalid username or password');
    }

    const ok = await bcrypt.compare(password, customer.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Invalid username or password');
    }

    const refreshToken = randomBytes(32).toString('base64url');
    const session = await this.prisma.customerAuthSession.create({
      data: {
        customerId: customer.id,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(Date.now() + 7 * 86400000),
      },
    });
    return this.sessionResponse(customer, session.id, refreshToken);
  }

  async refresh(token: string) {
    const tokenHash = hashToken(token);
    const now = new Date();
    const session = await this.prisma.customerAuthSession.findUnique({
      where: { tokenHash },
      include: { customer: { include: { package: true, activeDiscount: true } } },
    });
    if (!session?.customer.passwordHash) throw new UnauthorizedException('Session is unavailable');

    const refreshToken = randomBytes(32).toString('base64url');
    const updated = await this.prisma.customerAuthSession.updateMany({
      where: { id: session.id, tokenHash, expiresAt: { gt: now } },
      data: { tokenHash: hashToken(refreshToken) },
    });
    if (!updated.count) throw new UnauthorizedException('Session is unavailable');
    return this.sessionResponse(session.customer, session.id, refreshToken);
  }

  async logout(refreshToken: string, accessToken?: string) {
    let payload: CustomerJwt | undefined;
    try {
      if (accessToken) {
        payload = await this.jwt.verifyAsync<CustomerJwt>(accessToken, { ...customerJwtOptions, algorithms: ['HS256'] });
      }
    } catch {
      // The current refresh token can revoke a session whose access token has expired.
    }
    const where = payload?.type === 'access' && typeof payload.sid === 'string' && Number.isSafeInteger(payload.sub)
      ? { id: payload.sid, customerId: payload.sub }
      : { tokenHash: hashToken(refreshToken) };
    await this.prisma.customerAuthSession.deleteMany({ where });
    return { ok: true };
  }

  private async sessionResponse(customer: { id: number; username: string }, sessionId: string, refreshToken: string) {
    const accessToken = await this.jwt.signAsync({
      sub: customer.id,
      sid: sessionId,
      role: 'customer',
      type: 'access',
    });
    return { accessToken, refreshToken, customer: this.publicCustomer(customer) };
  }

  async forgotPassword(username: string) {
    const customer = await this.prisma.customer.findUnique({ where: { username: username.trim().toLowerCase() } });
    if (!customer?.email) {
      return { ok: true, message: 'If this account exists, a reset code was sent to the registered email.' };
    }

    const code = String(randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await this.prisma.passwordResetToken.create({
      data: { customerId: customer.id, code, expiresAt },
    });

    await this.mail.sendPasswordReset(customer.email, customer.username, code);
    return {
      ok: true,
      message: 'If this account exists, a reset code was sent to the registered email.',
      emailHint: customer.email.replace(/(.{2}).+(@.+)/, '$1***$2'),
    };
  }

  async resetPassword(username: string, code: string, newPassword: string) {
    if (!newPassword || newPassword.length < 6) {
      throw new BadRequestException('Password must be at least 6 characters');
    }
    const customer = await this.prisma.customer.findUnique({ where: { username: username.trim().toLowerCase() } });
    if (!customer) throw new NotFoundException('Account not found');

    const token = await this.prisma.passwordResetToken.findFirst({
      where: {
        customerId: customer.id,
        code,
        used: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!token) throw new BadRequestException('Invalid or expired code');

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customer.id} FOR UPDATE`;
      const consumed = await tx.passwordResetToken.updateMany({
        where: { id: token.id, used: false, expiresAt: { gt: new Date() } },
        data: { used: true },
      });
      if (!consumed.count) throw new BadRequestException('Invalid or expired code');
      await tx.customer.update({ where: { id: customer.id }, data: { passwordHash } });
      await tx.customerPasswordSetup.deleteMany({ where: { customerId: customer.id } });
      await tx.customerAuthSession.deleteMany({ where: { customerId: customer.id } });
      await tx.customerHistory.create({
        data: { customerId: customer.id, action: 'updated', detail: { field: 'password_reset' } },
      });
    });

    return { ok: true, message: 'Password updated. You can log in with the new password.' };
  }

  async forgotUsername(email: string) {
    const trimmed = email.trim();
    const customers = await this.prisma.customer.findMany({
      where: {
        OR: [{ email: trimmed.toLowerCase() }, { email: trimmed }],
      },
    });
    const usernames = [...new Set(customers.map((c) => c.username))];
    if (usernames.length && trimmed) {
      await this.mail.sendUsernameReminder(trimmed, usernames);
    }
    return {
      ok: true,
      message: 'If that email is registered, we sent the username to your inbox.',
    };
  }

  publicCustomer(customer: any) {
    return {
      id: customer.id,
      username: customer.username,
      fullName: customer.fullName,
      firstName: customer.firstName,
      lastName: customer.lastName,
      cnic: decryptCnic(customer.cnic ?? null, 'customer'),
      phone: customer.phone,
      email: customer.email,
      address: customer.address,
      city: customer.city,
      status: customer.status,
      expiresAt: customer.expiresAt,
      isOnline: customer.isOnline,
      framedIp: customer.framedIp,
      nasIp: customer.nasIp,
      package: customer.package
        ? {
            id: customer.package.id,
            name: customer.package.name,
            downloadKbps: customer.package.downloadKbps,
            uploadKbps: customer.package.uploadKbps,
            pricePkr: customer.package.pricePkr,
            installationFeePkr: customer.package.installationFeePkr,
            durationMonths: customer.package.durationMonths,
          }
        : null,
      activeDiscount: customer.activeDiscount
        ? { id: customer.activeDiscount.id, name: customer.activeDiscount.name, type: customer.activeDiscount.type, value: customer.activeDiscount.value }
        : null,
    };
  }
}
