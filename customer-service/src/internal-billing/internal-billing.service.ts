import { NetworkService } from '../network/network.service';
import { serviceAccessDeadline } from '../network/service-access';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CustomerStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { subscriberPackagePrice } from '../packages/package-pricing';

@Injectable()
export class InternalBillingService {
  constructor(private readonly prisma: PrismaService, private readonly network: NetworkService) {}

  async listCustomers(query: { page?: number; pageSize?: number; cities?: string[] }) {
    const page = Math.max(Number(query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(query.pageSize) || 100, 1), 200);
    const where: Prisma.CustomerWhereInput = {};
    if (query.cities?.length) where.city = { in: query.cities };

    const [rows, total] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        include: {
          package: { include: { discounts: { where: { isActive: true } } } },
          connectionRequest: true,
          activeDiscount: true,
          addons: { where: { status: 'active' }, include: { addonType: true } },
        },
        orderBy: { id: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.customer.count({ where }),
    ]);

    return {
      items: rows.map((row) => this.toSnapshot(row)),
      total,
      page,
      pageSize,
      pages: Math.ceil(total / pageSize),
    };
  }

  async billingSnapshot(customerId: number) {
    const row = await this.prisma.customer.findUnique({
      where: { id: customerId },
      include: {
        package: { include: { discounts: { where: { isActive: true } } } },
        connectionRequest: true,
        radiusProfile: { select: { customerId: true } },
        activeDiscount: true,
        addons: { where: { status: 'active' }, include: { addonType: true } },
      },
    });
    if (!row) throw new NotFoundException('Customer not found');
    return this.toSnapshot(row);
  }

  async registerInitialInvoice(customerId: number, invoiceId: number) {
    if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) throw new BadRequestException('Invalid invoice');
    const bound = await this.prisma.connectionRequest.updateMany({
      where: { customerId, status: 'approved', installedAt: { not: null },
        OR: [{ initialInvoiceId: null }, { initialInvoiceId: invoiceId }],
        customer: { radiusProfile: { isNot: null } } },
      data: { initialInvoiceId: invoiceId },
    });
    if (!bound.count) throw new ConflictException('The initial invoice cannot be registered for this connection');
    return { ok: true };
  }

  async updateServiceStatus(customerId: number, body: { status: string; invoiceId?: number; reason?: string; source?: string }) {
    if (!['active', 'expired', 'suspended'].includes(body.status)) {
      throw new BadRequestException('Invalid status');
    }
    const { customer, applied } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customerId} FOR UPDATE`;
      const before = await tx.customer.findUnique({ where: { id: customerId }, include: { connectionRequest: true } });
      if (!before) throw new NotFoundException('Customer not found');
      if (body.status === 'active' && before.connectionRequest && !before.connectionRequest.activatedAt) {
        throw new ConflictException('Full payment of the initial invoice is required');
      }
      if (body.invoiceId && body.status !== 'active' &&
          await tx.customerHistory.findUnique({ where: { billingInvoiceId: body.invoiceId } })) {
        return { customer: before, applied: false };
      }
      if (before.status === body.status) return { customer: before, applied: true };
      const customer = await tx.customer.update({ where: { id: customerId }, data: { status: body.status as CustomerStatus } });
      await tx.customerHistory.create({
        data: {
          customerId, action: 'status_changed',
          detail: { from: before.status, to: body.status, reason: body.reason ?? null, source: body.source ?? 'billing-service' },
        },
      });
      return { customer, applied: true };
    });
    if (applied && body.status !== 'active') await this.network.disconnect(customerId);
    const { passwordHash, connectionRequest, ...safe } = customer as typeof customer & { connectionRequest?: unknown };
    return { ...safe, applied };
  }

  async renewalApplied(customerId: number, body: { invoiceId?: number; expiresAt?: string; reason?: string; graceDays?: number }) {
    const invoiceId = body.invoiceId || null;
    const requestedExpiry = body.expiresAt ? new Date(body.expiresAt) : null;
    if (requestedExpiry && !Number.isFinite(requestedExpiry.getTime())) throw new BadRequestException('Invalid expiry');
    if (body.graceDays !== undefined && (!Number.isInteger(body.graceDays) || body.graceDays < 0 || body.graceDays > 30)) {
      throw new BadRequestException('Billing grace must be between 0 and 30 days');
    }
    const customer = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customerId} FOR UPDATE`;
      const before = await tx.customer.findUnique({ where: { id: customerId }, include: { package: true, connectionRequest: true, radiusProfile: { select: { customerId: true } } } });
      if (!before) throw new NotFoundException('Customer not found');
      if (invoiceId && await tx.customerHistory.findUnique({ where: { billingInvoiceId: invoiceId } })) return before;

      const connection = before.connectionRequest;
      const firstActivation = connection && !connection.activatedAt;
      if (firstActivation && (!invoiceId || invoiceId !== connection.initialInvoiceId || !connection.installedAt ||
          !before.radiusProfile || !before.package?.isActive)) {
        throw new ConflictException('Activation requires installation, PPPoE provisioning, and full payment of the initial invoice');
      }

      const now = new Date();
      const base = before.expiresAt && serviceAccessDeadline(before.expiresAt, before.billingGraceDays) > now
        ? before.expiresAt
        : now;
      const expiresAt = requestedExpiry ?? new Date(base.getTime() + (before.package?.durationMonths || 1) * 30 * 86400000);
      const updated = await tx.customer.update({
        where: { id: customerId },
        data: { status: 'active', expiresAt, billingGraceDays: body.graceDays },
      });
      if (firstActivation) {
        await tx.connectionRequest.update({ where: { id: connection.id }, data: { activatedAt: now } });
      }
      await tx.customerHistory.create({
        data: {
          customerId, billingInvoiceId: invoiceId, action: 'updated',
          detail: {
            event: 'renewal_applied', invoiceId, expiresAt: expiresAt.toISOString(),
            reason: body.reason ?? null, source: 'billing-service',
          },
        },
      });
      return updated;
    });
    const { passwordHash, connectionRequest, radiusProfile, ...safe } = customer as typeof customer & {
      connectionRequest?: unknown;
      radiusProfile?: unknown;
    };
    return safe;
  }

  private toSnapshot(row: any) {
    const connection = row.connectionRequest;
    const pending = connection && !connection.activatedAt;
    const pricing = row.package ? subscriberPackagePrice(row.package, row.activeDiscount, connection) : null;

    return {
      customerId: row.id,
      username: row.username,
      radiusUsername: row.radiusUsername ?? row.username,
      fullName: row.fullName,
      city: row.city,
      email: row.email,
      phone: row.phone,
      whatsapp: row.phone,
      dealerId: row.dealerId,
      branchId: row.branchId,
      areaId: row.areaId,
      subscriptionId: row.packageId ? `${row.id}-${row.packageId}` : null,
      status: row.status,
      expiresAt: row.expiresAt,
      billingGraceDays: row.billingGraceDays ?? 3,
      package: row.package
        ? {
            id: row.package.id,
            name: row.package.name,
            monthlyPricePkr: pricing!.price,
            installationFeePkr: Number(pending ? connection.installationFeePkr : row.package.installationFeePkr),
          }
        : null,
      discount: pricing?.offer ?? null,
      activeAddons: (pending ? [] : row.addons || []).map((addon: any) => ({
        code: addon.addonCode,
        name: addon.addonType?.name || addon.addonCode,
        monthlyPricePkr: Number(addon.addonType?.pricePkr || 0),
      })),
      isExistingSubscriber: !pending,
      connectionReadyForInvoice: Boolean(pending && connection.installedAt && row.radiusProfile && row.package?.isActive),
      initialInvoiceId: connection?.initialInvoiceId ?? null,
    };
  }
}
