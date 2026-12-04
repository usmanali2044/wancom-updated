import { customerIdentity, identityConflict } from '../auth/customer-identity';
import { discountPaisa, packageDiscount, planPrice, subscriberPackagePrice } from '../packages/package-pricing';
import { NetworkService } from '../network/network.service';
import { BadRequestException, Inject, Injectable, NotFoundException, UnauthorizedException, forwardRef } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { AuthService } from '../auth/auth.service';
import { BillingClient } from '../billing/billing.client';
import { PrismaService } from '../prisma/prisma.service';
import { SentimentService } from '../sentiment/sentiment.service';
import { lockPackage, offeredPackage } from '../packages/package-availability';
import { optionalPhone } from './phone';

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly network: NetworkService,
    private readonly auth: AuthService,
    private readonly sentiment: SentimentService,
    @Inject(forwardRef(() => BillingClient)) private readonly billing: BillingClient,
  ) {}

  async me(customerId: number) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      include: {
        package: { include: { discounts: { where: { isActive: true } } } },
        activeDiscount: true,
        connectionRequest: { select: { activatedAt: true, monthlyPricePkr: true, quotedOffer: true } },
      },
    });
    if (!customer) throw new NotFoundException();
    const account = this.auth.publicCustomer(customer);
    if (customer.package && account.package) {
      const { price, offer } = subscriberPackagePrice(customer.package, customer.activeDiscount, customer.connectionRequest);
      Object.assign(account.package, planPrice(price, offer));
    }
    return { ...account, ...await this.network.connection(customerId) };
  }

  async updateMe(customerId: number, data: { phone?: string; email?: string; address?: string; city?: string }) {
    const before = await this.prisma.customer.findUnique({ where: { id: customerId } });
    if (!before) throw new NotFoundException();

    const customer = await this.prisma.customer.update({
      where: { id: customerId },
      data: {
        phone: optionalPhone(data.phone),
        email: data.email === undefined ? undefined : customerIdentity(data.email).email,
        address: data.address,
        city: data.city,
      },
      include: { package: true, activeDiscount: true },
    }).catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw identityConflict();
      throw error;
    });
    await this.prisma.customerHistory.create({
      data: { customerId, action: 'updated', detail: data as object },
    });
    return this.auth.publicCustomer(customer);
  }

  async packages() {
    const packages = await this.prisma.package.findMany({
      where: offeredPackage,
      include: { discounts: { where: { isActive: true }, orderBy: { value: 'desc' } } },
      orderBy: { pricePkr: 'asc' },
    });
    return packages.map((pkg) => {
      const price = Number(pkg.pricePkr);
      return { ...pkg, ...planPrice(price, packageDiscount(price, pkg.discounts)) };
    });
  }

  async upgrade(customerId: number, packageId: number) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customerId} FOR UPDATE`;
      const pkg = await lockPackage(tx, packageId);
      if (!pkg) throw new NotFoundException('Package not found');
      if (!pkg.isActive || pkg.retiredAt) throw new BadRequestException('This package is no longer available for plan changes');
      const customer = await tx.customer.findUnique({ where: { id: customerId }, include: { package: true } });
      if (!customer) throw new NotFoundException();
      if (customer.packageId === pkg.id) throw new NotFoundException('This is already your current package');
      const type = customer.package && pkg.downloadKbps < customer.package.downloadKbps ? 'downgrade' : 'upgrade';
      return this.createServiceRequest(customer.id, { type, requestedPackageId: pkg.id }, tx);
    });
  }

  renewal(customerId: number) {
    return this.createServiceRequest(customerId, { type: 'renewal' });
  }

  serviceRequests(customerId: number) {
    return this.prisma.serviceRequest.findMany({
      where: { customerId },
      include: { currentPackage: true, requestedPackage: true, addonType: true, discount: true },
      orderBy: { requestedAt: 'desc' },
      take: 50,
    });
  }

  async usage(customerId: number) {
    return this.network.usage(customerId);
  }

  history(customerId: number) {
    return this.prisma.customerHistory.findMany({
      where: {
        customerId,
        NOT: { action: 'synced_from_sas4' },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  addons(customerId: number) {
    return this.prisma.customerAddon.findMany({
      where: { customerId },
      include: { addonType: true },
    });
  }

  async requestAddon(customerId: number, addonCode: string) {
    const addon = await this.prisma.addonType.findUnique({ where: { code: addonCode } });
    if (!addon?.isActive) throw new NotFoundException('Add-on not found');
    const existing = await this.prisma.customerAddon.findUnique({ where: { customerId_addonCode: { customerId, addonCode } } });
    if (existing?.status === 'active') throw new BadRequestException('This service is already active on your account');
    await this.prisma.customerAddon.upsert({
      where: { customerId_addonCode: { customerId, addonCode } },
      create: { customerId, addonCode, status: 'pending' }, update: { status: 'pending' },
    });
    return this.createServiceRequest(customerId, { type: 'addon', addonCode });
  }

  speedTests(customerId: number) {
    return this.prisma.speedTest.findMany({
      where: { customerId },
      orderBy: { testedAt: 'desc' },
      take: 20,
    });
  }

  saveSpeedTest(customerId: number, dto: { pingMs?: number; downloadMbps: number; uploadMbps: number }) {
    return this.prisma.speedTest.create({
      data: {
        customerId,
        pingMs: dto.pingMs,
        downloadMbps: dto.downloadMbps,
        uploadMbps: dto.uploadMbps,
      },
    });
  }

  complaints(customerId: number) {
    return this.prisma.complaint.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createFeedback(
    customerId: number,
    dto: { feedbackType: string; serviceCode?: string; body: string },
  ) {
    const feedbackType = dto.feedbackType?.trim().toLowerCase();
    if (!['overall', 'service', 'package', 'technician'].includes(feedbackType)) {
      throw new BadRequestException('Select a valid feedback type');
    }
    const body = dto.body?.trim();
    if (!body || body.length < 3) throw new BadRequestException('Feedback must contain at least 3 characters');

    let referenceCode: string | null = null;
    let referenceName: string | null = null;
    if (feedbackType === 'service') {
      if (!dto.serviceCode) throw new BadRequestException('Select an active service');
      const addon = await this.prisma.customerAddon.findFirst({
        where: { customerId, status: 'active', addonType: { code: dto.serviceCode } },
        include: { addonType: true },
      });
      if (!addon) throw new BadRequestException('The selected service is not active on this account');
      referenceCode = addon.addonType.code;
      referenceName = addon.addonType.name;
    } else if (feedbackType === 'package') {
      const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, include: { package: true } });
      if (!customer?.package) throw new BadRequestException('No package is assigned to this account');
      referenceCode = String(customer.package.id);
      referenceName = customer.package.name;
    } else if (feedbackType === 'technician') {
      referenceName = 'Technician';
    }

    const label = `${feedbackType} feedback${referenceName ? ` for ${referenceName}` : ''}`;
    const analysis = await this.sentiment.analyze(`${label}. ${body}`);
    return this.prisma.complaint.create({
      data: {
        customerId,
        subject: label,
        feedbackType,
        feedbackReferenceCode: referenceCode,
        feedbackReferenceName: referenceName,
        body,
        ...analysis,
      },
    });
  }

  addonCatalog() {
    return this.prisma.addonType.findMany({ where: { isActive: true } });
  }

  devices(customerId: number) {
    return this.prisma.customerDevice.findMany({ where: { customerId } });
  }

  async registerDevice(
    customerId: number,
    dto: { serial?: string; model?: string; mac?: string; deviceType?: 'onu' | 'router' | 'other' },
  ) {
    return this.prisma.customerDevice.create({
      data: {
        customerId,
        deviceType: dto.deviceType ?? 'onu',
        serial: dto.serial,
        model: dto.model,
        mac: dto.mac,
        status: 'unknown',
      },
    });
  }

  async changePassword(customerId: number, currentPassword: string, newPassword: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer?.passwordHash) throw new NotFoundException();

    const ok = await bcrypt.compare(currentPassword, customer.passwordHash);
    if (!ok) throw new UnauthorizedException('Current password is incorrect');

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.prisma.customer.update({
      where: { id: customerId },
      data: { passwordHash, authSessions: { deleteMany: {} } },
    });
    await this.prisma.customerHistory.create({
      data: { customerId, action: 'updated', detail: { field: 'password' } },
    });
    return { ok: true };
  }

  async session(customerId: number) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw new NotFoundException();
    const connection = await this.network.connection(customerId);
    return {
      ...connection,
      nasName: null,
      username: customer.username,
      note: connection.isOnline ? 'Connected' : 'No active PPPoE session reported.',
    };
  }

  async bill(customerId: number) {
    return this.localBillEstimate(customerId);
  }

  async billFromBillingOrEstimate(customerId: number) {
    try {
      const summary = await this.billing.getSummary(customerId);
      const next = summary.nextInvoice;
      const items = next?.items || [];
      const packageItem = items.find((i: any) => i.type === 'package');
      const discountItem = items.find((i: any) => i.type === 'discount');
      const addonItems = items.filter((i: any) => i.type === 'addon');
      const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
      return {
        customerId,
        username: customer?.username,
        packageName: next?.packageName || packageItem?.description || null,
        monthlyPkr: packageItem ? Number(packageItem.unitAmount) : 0,
        discount: discountItem
          ? { name: discountItem.description, amountPkr: Math.abs(Number(discountItem.lineTotal)) }
          : null,
        netMonthlyPkr: packageItem
          ? Math.max(0, Number(packageItem.lineTotal) + Number(discountItem?.lineTotal || 0))
          : 0,
        addOns: addonItems.map((a: any) => ({
          code: a.referenceId,
          name: a.description,
          monthlyPkr: Number(a.lineTotal),
        })),
        addOnsMonthlyPkr: addonItems.reduce((s: number, a: any) => s + Number(a.lineTotal), 0),
        installationFeePkr: Number(next?.installationTotal || 0),
        nextInvoicePkr: next ? Number(next.total) : 0,
        walletBalance: Number(summary.creditBalance || 0),
        creditBalance: Number(summary.creditBalance || 0),
        status: customer?.status,
        expiresAt: customer?.expiresAt,
        payablePkr: Number(summary.currentlyDuePkr || 0),
        openInvoice: next || null,
        estimate: false,
        note: Number(summary.currentlyDuePkr || 0) > 0
          ? (next?.onboardingCustomerId ? 'Pay the full first invoice to activate your connection.' : 'You have an open balance.')
          : 'No outstanding amount right now. Pay online when a bill is due.',
      };
    } catch {
      return this.localBillEstimate(customerId);
    }
  }

  private async localBillEstimate(customerId: number) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      include: { package: { include: { discounts: { where: { isActive: true } } } }, activeDiscount: true, addons: { where: { status: 'active' }, include: { addonType: true } } },
    });
    if (!customer) throw new NotFoundException();
    const price = Number(customer.package?.pricePkr ?? 0);
    const assigned = customer.activeDiscount?.packageId === customer.package?.id ? customer.activeDiscount : null;
    const discount = packageDiscount(price, customer.package?.discounts ?? [], assigned);
    const savings = discountPaisa(price, discount);
    const discountPkr = savings / 100;
    const netMonthlyPkr = (Math.round(price * 100) - savings) / 100;
    const addOns = customer.addons.map((item) => ({
      code: item.addonCode,
      name: item.addonType.name,
      monthlyPkr: Number(item.addonType.pricePkr),
    }));
    const addOnsMonthlyPkr = addOns.reduce((total, item) => total + item.monthlyPkr, 0);
    const nextInvoicePkr = netMonthlyPkr + addOnsMonthlyPkr;
    return {
      customerId,
      username: customer.username,
      packageName: customer.package?.name ?? null,
      monthlyPkr: price,
      discount: discount ? { name: discount.name, type: discount.type, value: discount.value, amountPkr: discountPkr } : null,
      netMonthlyPkr,
      addOns,
      addOnsMonthlyPkr,
      installationFeePkr: 0,
      installationFeeNote: 'No installation fee for an existing WANCOM subscriber.',
      nextInvoicePkr,
      walletBalance: 0,
      creditBalance: 0,
      status: customer.status,
      expiresAt: customer.expiresAt,
      payablePkr: customer.status === 'expired' ? nextInvoicePkr : 0,
      estimate: true,
      note:
        customer.status === 'expired'
          ? 'Your package has expired. Pay your bill to restore internet.'
          : 'No outstanding amount right now. Pay online when a bill is due.',
    };
  }

  config() {
    return {
      whatsappNumber: process.env.WHATSAPP_NUMBER || '923001234567',
      brand: 'WANCOM',
      supportHours: '24/7',
    };
  }

  private async createServiceRequest(
    customerId: number,
    input: { type: 'upgrade' | 'downgrade' | 'renewal' | 'addon'; requestedPackageId?: number; addonCode?: string },
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const customer = await client.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw new NotFoundException();
    const duplicate = await client.serviceRequest.findFirst({
      where: { customerId, type: input.type, requestedPackageId: input.requestedPackageId ?? null, addonCode: input.addonCode ?? null, status: 'pending' },
    });
    if (duplicate) return duplicate;
    const request = await client.serviceRequest.create({
      data: { customerId, type: input.type, currentPackageId: customer.packageId, requestedPackageId: input.requestedPackageId, addonCode: input.addonCode },
      include: { currentPackage: true, requestedPackage: true, addonType: true },
    });
    await client.customerHistory.create({
      data: { customerId, action: 'service_requested', detail: { requestId: request.id, type: input.type, requestedPackageId: input.requestedPackageId, addonCode: input.addonCode } },
    });
    return request;
  }
}
