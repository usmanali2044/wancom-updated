import { customerCnic, normalizeCnic } from '../privacy/cnic';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Sas4Client } from '../sas4/sas4.client';
import { isPhoneNumber } from '../customers/phone';

@Injectable()
export class SyncService {
  private readonly log = new Logger(SyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sas4: Sas4Client,
  ) {}

  mapStatus(data: any, enabled: boolean, expiresAt?: Date | null) {
    if (!enabled) return 'suspended' as const;
    if (expiresAt && expiresAt.getTime() <= Date.now()) return 'expired' as const;
    if (data?.status && data.status.expiration === false) return 'expired' as const;
    return 'active' as const;
  }

  /** Pull one SAS4 user into Customer DB (source of truth for AAA fields). */
  async syncOneFromSas4(sas4UserId: number) {
    const raw = await this.sas4.getUser(sas4UserId);
    const data = raw?.data ?? raw;
    if (!data?.id && !data?.username) {
      return { ok: false, reason: 'sas4_user_missing', sas4UserId };
    }

    const enabled = data.enabled !== 0 && data.enabled !== false;
    const expiresAt = data.expiration ? new Date(data.expiration) : null;
    const status = this.mapStatus(data, enabled, expiresAt);
    const profileId = Number(data.profile_id);
    const pkg = Number.isFinite(profileId)
      ? await this.prisma.package.findUnique({ where: { sas4ProfileId: profileId } })
      : null;

    const existing = await this.prisma.customer.findUnique({ where: { sas4UserId } });
    const importedPhone = String(data.phone ?? '').trim().replace(/^\+92(?=3[0-9]{9}$)/, '0');
    const base = {
      username: String(data.username),
      fullName: `${data.firstname || ''} ${data.lastname || ''}`.trim() || String(data.username),
      firstName: data.firstname || null,
      lastName: data.lastname || null,
      email: data.email ? String(data.email).toLowerCase() : null,
      phone: isPhoneNumber(importedPhone) ? importedPhone : existing?.phone ?? null,
      address: data.address || null,
      city: data.city || null,
      ...customerCnic(normalizeCnic(String(data.national_id ?? ''))),
      packageId: pkg?.id ?? existing?.packageId ?? null,
      sas4Enabled: enabled,
      status,
      expiresAt,
      lastSyncedAt: new Date(),
    };

    const customer = existing
      ? await this.prisma.customer.update({ where: { sas4UserId }, data: base, include: { package: true } })
      : await this.prisma.customer.create({
          data: { sas4UserId, ...base },
          include: { package: true },
        });

    // Do not write synced_from_sas4 into customer-facing history

    return { ok: true, customerId: customer.id, sas4UserId, username: customer.username, status, packageId: customer.packageId };
  }

  /** Full reconcile: every SAS4 user ↔ Customer DB. */
  async reconcileAll() {
    const listed: any[] = [];
    for (let page = 1; page <= 30; page++) {
      const r = await this.sas4.listUsersPage(page);
      const batch = r?.data ?? [];
      listed.push(...batch);
      if (page >= (r?.last_page || 1)) break;
    }

    const results = {
      sas4Count: listed.length,
      synced: 0,
      created: 0,
      updated: 0,
      removedLocal: 0,
      errors: [] as string[],
    };

    const seen = new Set<number>();
    for (const u of listed) {
      const id = Number(u.id);
      if (!Number.isFinite(id)) continue;
      seen.add(id);
      try {
        const before = await this.prisma.customer.findUnique({ where: { sas4UserId: id } });
        await this.syncOneFromSas4(id);
        results.synced++;
        if (before) results.updated++;
        else results.created++;
      } catch (e: any) {
        results.errors.push(`${id}:${e?.message || e}`);
      }
    }

    // Local rows that no longer exist in SAS4
    const locals = await this.prisma.customer.findMany();
    for (const c of locals) {
      if (!seen.has(c.sas4UserId)) {
        await this.prisma.customer.delete({ where: { id: c.id } });
        results.removedLocal++;
        this.log.warn(`Removed local orphan customer ${c.username} (sas4 ${c.sas4UserId})`);
      }
    }

    this.log.log(`Reconcile done ${JSON.stringify({ ...results, errors: results.errors.length })}`);
    return results;
  }
}
