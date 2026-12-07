import { requirePhone } from '../customers/phone';
import { connectionDuplicateKey, customerCnic, decryptCnic, encryptCnic, normalizedAddress, requireCnic } from '../privacy/cnic';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { assertAvailableIdentity, customerIdentity, identityConflict } from '../auth/customer-identity';
import { PasswordSetupService } from '../auth/password-setup.service';
import { MailService } from '../mail/mail.service';
import { NetworkService } from '../network/network.service';
import { PrismaService } from '../prisma/prisma.service';
import { lockPackage, offeredPackage } from '../packages/package-availability';
import { packageDiscount, planPrice, subscriberPackagePrice } from '../packages/package-pricing';

const include = {
  package: { include: { discounts: { where: { isActive: true } } } },
  customer: { select: { username: true, status: true, passwordHash: true, radiusProfile: { select: { customerId: true } } } },
} satisfies Prisma.ConnectionRequestInclude;

export type ConnectionScope = { branchIds?: number[]; dealerId?: number | null; cities?: string[] };
export type ConnectionView = 'approval' | 'payment';
const requestViews: Record<ConnectionView, Prisma.ConnectionRequestWhereInput> = {
  approval: { status: 'submitted' },
  payment: { status: 'approved', initialInvoiceId: { not: null }, activatedAt: null },
};
const duplicateMessage = 'An application already exists for this CNIC and installation address. Contact WANCOM with your original reference.';

function connectionForStaff<T extends { cnic: string | null; customer: { passwordHash: string | null } | null; package: Parameters<typeof subscriberPackagePrice>[0] & { name: string; isActive: boolean; retiredAt: Date | null }; activatedAt: Date | null; monthlyPricePkr: Prisma.Decimal; installationFeePkr: Prisma.Decimal; quotedOffer: Prisma.JsonValue }>(row: T) {
  const { customer, package: pkg, ...request } = row;
  const { price, offer } = subscriberPackagePrice(pkg, null, { ...row, activatedAt: null });
  const pricing = planPrice(price, offer);
  const { passwordHash, ...profile } = customer ?? {};
  return { ...request, package: { name: pkg.name, isActive: row.package.isActive, retiredAt: row.package.retiredAt },
    planPricing: pricing, firstInvoicePkr: (Math.round(pricing.netPricePkr * 100) + Math.round(Number(row.installationFeePkr) * 100)) / 100,
    cnic: decryptCnic(row.cnic, 'connection'), customer: customer ? { ...profile, hasAppPassword: Boolean(passwordHash) } : null };
}

@Injectable()
export class ConnectionsService {
  constructor(private readonly prisma: PrismaService, private readonly mail: MailService, private readonly network: NetworkService, private readonly setup: PasswordSetupService) {}

  async catalog() {
    const plans = await this.prisma.package.findMany({
      where: { ...offeredPackage, pricePkr: { gt: 0 }, downloadKbps: { gt: 0 }, uploadKbps: { gt: 0 } },
      select: { id: true, name: true, downloadKbps: true, uploadKbps: true, pricePkr: true,
        installationFeePkr: true, durationMonths: true, discounts: { where: { isActive: true } } },
      orderBy: { pricePkr: 'asc' },
    });
    return plans.map(({ discounts, ...plan }) => {
      const price = Number(plan.pricePkr);
      const pricing = planPrice(price, packageDiscount(price, discounts));
      return {
        ...plan, ...pricing,
        firstInvoicePkr: (Math.round(pricing.netPricePkr * 100) + Math.round(Number(plan.installationFeePkr) * 100)) / 100,
      };
    });
  }

  async submit(input: {
    submissionKey: string; fullName: string; email: string; phone: string; address: string;
    cnic: string; latitude: number | null; longitude: number | null; notes?: string;
    city: string; dealerId: number | null; branchId: number; areaId: number; areaName: string; packageId: number;
  }) {
    const identity = customerIdentity(input.email);
    input = { ...input, email: identity.email, phone: requirePhone(input.phone, true) };
    const matchingPhones = [input.phone, `+92${input.phone.slice(1)}`];
    const cnic = requireCnic(input.cnic);
    const duplicateKey = connectionDuplicateKey(cnic, input.areaId, input.address);
    const replay = (row: { id: string; fullName: string; email: string; phone: string; address: string; cnic: string | null;
      areaId: number; packageId: number; latitude: number | null; longitude: number | null; notes: string | null;
      status: 'submitted' | 'approved' | 'rejected' }) => {
      if (row.fullName !== input.fullName || row.email !== input.email || !matchingPhones.includes(row.phone) ||
          row.address !== input.address || decryptCnic(row.cnic, 'connection') !== cnic || row.areaId !== input.areaId ||
          row.packageId !== input.packageId || row.latitude !== input.latitude || row.longitude !== input.longitude ||
          (row.notes ?? '') !== (input.notes ?? '')) {
        throw new ConflictException('This submission was already used for different application details');
      }
      return { reference: row.id, status: row.status, receiptSent: null };
    };
    const old = await this.prisma.connectionRequest.findUnique({ where: { submissionKey: input.submissionKey } });
    if (old) return replay(old);
    await assertAvailableIdentity(this.prisma, identity);
    if (await this.prisma.connectionRequest.findFirst({
      where: { email: identity.email, status: 'submitted' }, select: { id: true },
    })) {
      const completed = await this.prisma.connectionRequest.findUnique({ where: { submissionKey: input.submissionKey } });
      if (completed) return replay(completed);
      throw new ConflictException('An application already exists for this email address');
    }
    const legacy = await this.prisma.connectionRequest.findMany({
      where: {
        duplicateKey: null, cnic: null, areaId: input.areaId, status: { not: 'rejected' },
        OR: [{ email: input.email }, { phone: { in: matchingPhones } }],
      },
      select: { address: true },
    });
    if (legacy.some((item) => normalizedAddress(item.address) === normalizedAddress(input.address))) {
      throw new ConflictException('A connection application already exists at this address for the provided contact details.');
    }
    let request;
    try {
      request = await this.prisma.$transaction(async (tx) => {
        const pkg = await lockPackage(tx, input.packageId);
        if (!pkg?.isActive || pkg.retiredAt || !pkg.pricePkr.gt(0) || pkg.downloadKbps <= 0 || pkg.uploadKbps <= 0) {
          throw new BadRequestException('Select an available internet package');
        }
        const offers = await tx.packageDiscount.findMany({ where: { packageId: pkg.id, isActive: true } });
        return tx.connectionRequest.create({
          data: { ...input, cnic: encryptCnic(cnic, 'connection'), id: randomUUID(), duplicateKey, monthlyPricePkr: pkg.pricePkr,
            installationFeePkr: pkg.installationFeePkr,
            quotedOffer: { discount: packageDiscount(Number(pkg.pricePkr), offers) } },
        });
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const existing = await this.prisma.connectionRequest.findUnique({ where: { submissionKey: input.submissionKey } });
      if (existing) return replay(existing);
      if (await this.prisma.connectionRequest.findUnique({ where: { duplicateKey }, select: { id: true } })) {
        throw new ConflictException(duplicateMessage);
      }
      throw error;
    }
    const receiptSent = await this.mail.sendConnectionReceipt(request.email, request.id).then(() => true, () => false);
    return { reference: request.id, status: request.status, receiptSent };
  }

  private where(scope: ConnectionScope): Prisma.ConnectionRequestWhereInput {
    return {
      ...(scope.branchIds ? { branchId: { in: scope.branchIds } } : {}),
      ...(scope.dealerId !== undefined ? { dealerId: scope.dealerId } : {}),
      ...(scope.cities ? { city: { in: scope.cities } } : {}),
    };
  }

  async list(scope: ConnectionScope & { view?: ConnectionView }) {
    const rows = await this.prisma.connectionRequest.findMany({
      where: { ...this.where(scope), ...(scope.view ? requestViews[scope.view] : {}) },
      include, omit: { duplicateKey: true, submissionKey: true }, orderBy: { createdAt: 'desc' }, take: 200,
    });
    return rows.map(connectionForStaff);
  }

  async summary(scope: ConnectionScope) {
    const where = this.where(scope);
    const [approval, payment] = await Promise.all([
      this.prisma.connectionRequest.count({ where: { ...where, ...requestViews.approval } }),
      this.prisma.connectionRequest.count({ where: { ...where, ...requestViews.payment } }),
    ]);
    return { approval, payment };
  }

  async installationQueue() {
    return this.prisma.connectionRequest.findMany({ where: { status: 'approved', installedAt: null, customerId: { not: null } },
      select: { id: true, status: true, installedAt: true, customerId: true, branchId: true, areaId: true, fullName: true, phone: true, address: true, city: true, latitude: true, longitude: true },
      orderBy: { createdAt: 'asc' } });
  }

  async review(id: string, input: ConnectionScope & {
    decision: 'approved' | 'rejected'; actorId: number; cnic?: string; staffNote?: string;
  }) {
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM connection_requests WHERE id = ${id} FOR UPDATE`;
      const request = await tx.connectionRequest.findFirst({ where: { id, ...this.where(input) }, include });
      if (!request) throw new NotFoundException('Connection request not found');
      if (request.status === input.decision) return { request, changed: false };
      if (request.status !== 'submitted') throw new ConflictException('This request was already reviewed');

      let customerId: number | undefined;
      if (input.decision === 'approved') {
        const pkg = await lockPackage(tx, request.packageId);
        if (!pkg?.isActive || pkg.retiredAt) throw new ConflictException('This package is no longer available for new connections');
        const verifiedCnic = requireCnic(input.cnic);
        if (request.cnic && decryptCnic(request.cnic, 'connection') !== verifiedCnic) throw new BadRequestException('The verified CNIC must match the application');
        const identity = customerIdentity(request.email);
        await assertAvailableIdentity(tx, identity);
        const customer = await tx.customer.create({
          data: {
            ...identity,
            fullName: request.fullName, phone: request.phone, address: request.address,
            ...customerCnic(verifiedCnic), packageId: request.packageId, city: request.city, areaId: request.areaId,
            branchId: request.branchId, dealerId: request.dealerId, status: 'suspended',
            history: { create: { action: 'created', detail: { source: 'connection_request', reference: id, actorId: input.actorId } } },
          },
        });
        customerId = customer.id;
      }
      const revised = await tx.connectionRequest.update({
        where: { id },
        data: { status: input.decision, customerId, reviewedBy: input.actorId, reviewedAt: new Date(), staffNote: input.staffNote,
          ...(input.decision === 'rejected' ? { duplicateKey: null } : {}),
        },
        include,
      });
      return { request: revised, changed: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }).catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw identityConflict();
      throw error;
    });
    const row = result.request;
    const mailSent = result.changed ? await this.notify(row.email,
      row.status === 'approved' ? 'WANCOM connection approved' : 'WANCOM connection request update',
      row.status === 'approved'
        ? `Request ${row.id} was approved. We will arrange your installation. After installation you will receive a welcome email with your app username and password setup link. Service starts after installation and full payment of the first invoice.`
        : `We could not approve request ${row.id}. Contact WANCOM if you need more information.`,
    ) : null;
    return { ...connectionForStaff(row), mailSent };
  }

  async install(id: string, scope: ConnectionScope & { actorId?: number; technicianJobId?: number }) {
    if (!scope.technicianJobId || !scope.actorId) throw new ConflictException('The branch manager must approve a technician completion before recording installation');
    const base = process.env.ADMIN_SERVICE_URL;
    const secret = process.env.INTERNAL_SERVICE_SECRET;
    if (!base || !secret) throw new ConflictException('Technician approval service is unavailable');
    const proof = await fetch(base + '/internal/technician-dispatch/installation-proof', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-service-secret': secret },
      body: JSON.stringify({ jobId: scope.technicianJobId, connectionId: id, actorId: scope.actorId }), signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    if (!proof?.ok) throw new ConflictException('The branch manager must review a submitted technician completion');
    const where = { id, ...this.where(scope), status: 'approved' as const };
    const updated = await this.prisma.connectionRequest.updateMany({
      where: { ...where, installedAt: null }, data: { installedAt: new Date() },
    });
    const request = await this.prisma.connectionRequest.findFirst({ where, include });
    if (!request) throw new NotFoundException('Approved connection request not found');
    const setupMailSent = updated.count && request.customerId && !request.customer?.passwordHash
      ? await this.setup.send(request.customerId).catch(() => false)
      : null;
    return { ...connectionForStaff(request), changed: Boolean(updated.count), setupMailSent };
  }

  async resendSetup(id: string, scope: ConnectionScope) {
    const request = await this.prisma.connectionRequest.findFirst({
      where: { id, ...this.where(scope), status: 'approved', installedAt: { not: null } },
      select: { customerId: true },
    });
    if (!request?.customerId) throw new NotFoundException('Installed connection request not found');
    return { setupMailSent: await this.setup.send(request.customerId) };
  }

  async provision(id: string, input: ConnectionScope & Parameters<NetworkService['provision']>[1]) {
    const request = await this.prisma.connectionRequest.findFirst({ where: { id, ...this.where(input), status: 'approved' } });
    if (!request?.customerId) throw new NotFoundException('Approved connection request not found');
    if (!request.installedAt) throw new ConflictException('Record installation before provisioning PPPoE');
    if (request.activatedAt) throw new ConflictException('Manage this active line from the customer record');
    await this.network.provision(request.customerId, input);
    return connectionForStaff(await this.prisma.connectionRequest.findUniqueOrThrow({ where: { id }, include }));
  }

  async invoiceTarget(id: string, scope: ConnectionScope) {
    const request = await this.prisma.connectionRequest.findFirst({ where: { id, ...this.where(scope), status: 'approved' }, include });
    if (!request?.customerId) throw new NotFoundException('Approved connection request not found');
    if (!request.installedAt) throw new ConflictException('Complete installation before issuing its invoice');
    return { customerId: request.customerId };
  }

  private async notify(email: string, subject: string, message: string) {
    try {
      await this.mail.send(email, subject, `<p>${message}</p>`);
      return true;
    } catch {
      return false;
    }
  }
}
