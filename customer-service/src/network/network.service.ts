import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { serviceAccessDeadline } from './service-access';

const bytesPerMiB = 1024 ** 2;
const usernamePattern = /^[a-z0-9._+-]{1,80}$/i;
const radiusIdentity = (username: string) => ({ OR: [{ radiusUsername: username }, { radiusUsername: null, username }] });
const sessionPattern = /^[a-z0-9._:-]{1,128}$/i;
const maxCounter = 2n ** 64n - 1n;

export function normalizeMac(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{2}([:-]?[0-9a-f]{2}){5}$/i.test(value)) return null;
  return value.replace(/[:-]/g, '').toUpperCase().match(/.{2}/g)?.join(':') ?? null;
}

@Injectable()
export class NetworkService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  async provision(customerId: number, body: { password?: unknown; staticIp?: unknown; mac?: unknown }) {
    const { password, staticIp, mac } = body;
    if (typeof password !== 'string' || Buffer.byteLength(password) < 12 || Buffer.byteLength(password) > 72) {
      throw new BadRequestException('PPPoE password must be 12 to 72 bytes');
    }
    if (staticIp && (typeof staticIp !== 'string' || isIP(staticIp) !== 4)) {
      throw new BadRequestException('Static IP must be a valid IPv4 address');
    }
    const normalizedMac = normalizeMac(mac);
    if (mac && !normalizedMac) throw new BadRequestException('MAC address is invalid');

    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { username: true, passwordHash: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    if (customer.passwordHash && await bcrypt.compare(password, customer.passwordHash)) {
      throw new BadRequestException('Choose a separate PPPoE password');
    }

    const data = {
      passwordHash: await bcrypt.hash(password, 12),
      staticIp: typeof staticIp === 'string' && staticIp ? staticIp : null,
      mac: normalizedMac,
    };
    try {
      return await this.prisma.radiusProfile.upsert({
        where: { customerId },
        create: { customerId, ...data },
        update: data,
        select: { staticIp: true, mac: true },
      });
    } catch (error: any) {
      if (error?.code === 'P2002') throw new BadRequestException('Static IP is already assigned');
      throw error;
    }
  }

  async authorize(body: { username?: unknown; password?: unknown; mac?: unknown }) {
    const { username, password } = body;
    if (typeof username !== 'string' || !usernamePattern.test(username) || typeof password !== 'string' ||
        !password || Buffer.byteLength(password) > 72) return { accepted: false };
    const customer = await this.prisma.customer.findFirst({
      where: radiusIdentity(username.toLowerCase()),
      include: { package: true, radiusProfile: true, connectionRequest: { select: { activatedAt: true } } },
    });
    if (customer?.status !== 'active' || (customer.connectionRequest && !customer.connectionRequest.activatedAt) || !customer.expiresAt || !customer.package?.isActive || !customer.radiusProfile ||
        (customer.radiusProfile.mac && customer.radiusProfile.mac !== normalizeMac(body.mac)) ||
        !(await bcrypt.compare(password, customer.radiusProfile.passwordHash))) return { accepted: false };

    const accessUntil = serviceAccessDeadline(customer.expiresAt, customer.billingGraceDays);
    const seconds = Math.floor((accessUntil.getTime() - Date.now()) / 1000);
    if (seconds <= 0) return { accepted: false };
    return {
      accepted: true,
      sessionTimeout: Math.min(seconds, 2147483647),
      rateLimit: `${customer.package.uploadKbps}k/${customer.package.downloadKbps}k`,
      staticIp: customer.radiusProfile.staticIp,
    };
  }

  async account(body: {
    username?: unknown; nasIp?: unknown; sessionId?: unknown; status?: unknown; framedIp?: unknown;
    inputOctets?: unknown; outputOctets?: unknown; delay?: unknown; duration?: unknown;
  }) {
    if (typeof body.username !== 'string' || !usernamePattern.test(body.username) ||
        typeof body.nasIp !== 'string' || !isIP(body.nasIp) ||
        typeof body.sessionId !== 'string' || !sessionPattern.test(body.sessionId) ||
        !['Start', 'Interim-Update', 'Stop', '1', '2', '3'].includes(String(body.status))) {
      throw new BadRequestException('Invalid accounting record');
    }
    const input = this.counter(body.inputOctets);
    const output = this.counter(body.outputOctets);
    const duration = Math.min(Number(this.counter(body.duration)), 31_536_000);
    const delay = Math.min(Number(this.counter(body.delay)), 86_400);
    const now = new Date(Date.now() - delay * 1000);
    const startedAt = new Date(now.getTime() - duration * 1000);
    const stoppedAt = ['Stop', '2'].includes(String(body.status)) ? now : null;
    const framedIp = typeof body.framedIp === 'string' && isIP(body.framedIp) ? body.framedIp : null;
    const customer = await this.prisma.customer.findFirst({ where: radiusIdentity(body.username.toLowerCase()), select: { id: true } });
    if (!customer) return { ok: true };
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO radius_sessions (customer_id, nas_ip, session_id, started_at, last_update_at)
        VALUES (${customer.id}, ${body.nasIp}, ${body.sessionId}, ${startedAt}, ${now})
        ON DUPLICATE KEY UPDATE id = id
      `;
      const where = { customerId_nasIp_sessionId: { customerId: customer.id, nasIp: body.nasIp as string, sessionId: body.sessionId as string } };
      const session = await tx.radiusSession.findUniqueOrThrow({ where });
      const inputDelta = input > session.inputOctets ? input - session.inputOctets : 0n;
      const outputDelta = output > session.outputOctets ? output - session.outputOctets : 0n;
      await tx.radiusSession.update({
        where,
        data: {
          startedAt: startedAt < session.startedAt ? startedAt : session.startedAt,
          lastUpdateAt: now > session.lastUpdateAt ? now : session.lastUpdateAt,
          framedIp: now >= session.lastUpdateAt && framedIp ? framedIp : undefined,
          stoppedAt: session.stoppedAt ?? stoppedAt,
          inputOctets: { increment: inputDelta },
          outputOctets: { increment: outputDelta },
        },
      });
      if (inputDelta || outputDelta) {
        const usageDate = new Date(now);
        usageDate.setUTCHours(0, 0, 0, 0);
        await tx.$executeRaw`
          INSERT INTO radius_usage (customer_id, usage_date, input_octets, output_octets)
          VALUES (${customer.id}, ${usageDate}, ${inputDelta}, ${outputDelta})
          ON DUPLICATE KEY UPDATE input_octets = input_octets + ${inputDelta}, output_octets = output_octets + ${outputDelta}
        `;
      }
    });
    return { ok: true };
  }

  private counter(value: unknown) {
    if (value == null || value === '') return 0n;
    if (typeof value !== 'string' || !/^\d{1,20}$/.test(value) || BigInt(value) > maxCounter) {
      throw new BadRequestException('Invalid RADIUS counter');
    }
    return BigInt(value);
  }

  async connection(customerId: number) {
    const active = await this.prisma.radiusSession.findFirst({
      where: { customerId, stoppedAt: null, lastUpdateAt: { gte: new Date(Date.now() - 10 * 60_000) } },
      orderBy: { lastUpdateAt: 'desc' },
      select: { framedIp: true, nasIp: true },
    });
    return { isOnline: Boolean(active), framedIp: active?.framedIp ?? null, nasIp: active?.nasIp ?? null };
  }

  async usage(customerId: number) {
    const rows = await this.prisma.radiusUsage.findMany({
      where: { customerId }, orderBy: { usageDate: 'desc' }, take: 30,
    });
    return rows.reverse().map((row, index) => ({
      id: index + 1, usageDate: row.usageDate,
      uploadMb: Number(row.inputOctets) / bytesPerMiB, downloadMb: Number(row.outputOctets) / bytesPerMiB,
      uploadGb: Number(row.inputOctets) / bytesPerMiB / 1024, downloadGb: Number(row.outputOctets) / bytesPerMiB / 1024,
    }));
  }

  async disconnect(customerId: number) {
    const sessions = await this.prisma.radiusSession.findMany({
      where: { customerId, stoppedAt: null, lastUpdateAt: { gte: new Date(Date.now() - 10 * 60_000) } },
      include: { customer: { select: { username: true, radiusUsername: true } } },
    });
    if (!sessions.length) return;

    const host = this.config.get<string>('RADIUS_DISCONNECT_HOST');
    const port = this.config.get<string>('RADIUS_DISCONNECT_PORT') || '3799';
    const secret = this.config.get<string>('RADIUS_SHARED_SECRET');
    if (!host || !isIP(host) || !secret || !/^\d{1,5}$/.test(port)) {
      throw new ServiceUnavailableException('RADIUS disconnect is not configured');
    }

    const workdir = await mkdtemp(join(tmpdir(), 'wancom-radius-'));
    try {
      const secretFile = join(workdir, 'secret');
      await writeFile(secretFile, secret, { mode: 0o600 });
      for (const session of sessions) {
        const username = session.customer.radiusUsername ?? session.customer.username;
        if (!usernamePattern.test(username) || !sessionPattern.test(session.sessionId)) continue;
        await this.sendDisconnect(host, port, secretFile, username, session.sessionId);
        await this.prisma.radiusSession.updateMany({ where: { id: session.id, stoppedAt: null }, data: { stoppedAt: new Date() } });
      }
    } finally {
      await rm(workdir, { recursive: true, force: true });
    }
  }

  private sendDisconnect(host: string, port: string, secretFile: string, username: string, sessionId: string) {
    return new Promise<void>((resolve, reject) => {
      const binary = this.config.get<string>('RADIUS_RADCLIENT') || 'radclient';
      const endpoint = isIP(host) === 6 ? `[${host}]:${port}` : `${host}:${port}`;
      const child = spawn(binary, ['-r', '2', '-t', '2', '-S', secretFile, endpoint, 'disconnect']);
      let output = '';
      child.stdout.on('data', (chunk) => { output = (output + chunk).slice(-3000); });
      child.stderr.resume();
      child.stdin.on('error', () => {});
      const fail = () => reject(new ServiceUnavailableException('NAS did not acknowledge the RADIUS disconnect'));
      child.on('error', fail);
      child.on('close', () => {
        if (/Received Disconnect-ACK/.test(output) || /Error-Cause\s*=\s*Session-Context-Not-Found/.test(output)) resolve();
        else fail();
      });
      child.stdin.end(`User-Name = "${username}"\nAcct-Session-Id = "${sessionId}"\n`);
    });
  }
}
