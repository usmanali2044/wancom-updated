import { assertAvailableIdentity, customerIdentity, identityConflict } from '../auth/customer-identity';
import { cnicLookup, customerCnic, decryptCnic, normalizeCnic, requireCnic } from '../privacy/cnic';
import { discountPaisa, packageDiscount } from '../packages/package-pricing';
import { NetworkService } from '../network/network.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CustomerStatus, Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { lockPackage, offeredPackage } from '../packages/package-availability';
import { hasDeliveryAddress } from '../mail/mail.service';
import { optionalPhone, requirePhone } from '../customers/phone';

@Injectable()
export class InternalAdminService {
  constructor(private readonly prisma: PrismaService, private readonly network: NetworkService) {}

  async companyDashboard(branchId?: number) {
    const scope = branchId === undefined ? {} : { branchId };
    const [groups, pendingConnections, pendingServiceRequests, openComplaints] = await Promise.all([
      this.prisma.customer.groupBy({ by: ['branchId', 'city', 'status'], where: scope, _count: { _all: true } }),
      this.prisma.connectionRequest.count({ where: { ...scope, status: 'submitted' } }),
      this.prisma.serviceRequest.count({ where: { status: 'pending', customer: scope } }),
      this.prisma.complaint.count({ where: { status: { not: 'closed' }, customer: scope } }),
    ]);
    return { groups: groups.map(({ branchId, city, status, _count }) => ({ branchId, city, status, count: _count._all })),
      pendingConnections, pendingServiceRequests, openComplaints };
  }

  async monthlyGrowth(input: { city: string; branchIds: number[]; start: string; end: string; branchOnly?: boolean }) {
    const createdAt = { gte: new Date(input.start), lt: new Date(input.end) };
    const branchId = { in: input.branchIds };
    const scope: Prisma.CustomerWhereInput = input.branchOnly ? { branchId }
      : { OR: [{ city: input.city }, { city: null, branchId }] };
    const [newCustomers, statusChanges] = await Promise.all([
      this.prisma.customer.groupBy({ by: ['branchId'], where: { ...scope, createdAt }, _count: { _all: true } }),
      this.prisma.customerHistory.findMany({
        where: { customer: scope, action: 'status_changed', createdAt },
        select: { customerId: true, customer: { select: { branchId: true } }, detail: true },
      }),
    ]);
    const branches = new Map<number | null, { branchId: number | null; newCustomers: number; activated: number; suspended: number }>();
    const entry = (branchId: number | null) => {
      const row = branches.get(branchId) ?? { branchId, newCustomers: 0, activated: 0, suspended: 0 };
      branches.set(branchId, row);
      return row;
    };
    for (const group of newCustomers) entry(group.branchId).newCustomers = group._count._all;
    const counted = new Set<string>();
    for (const change of statusChanges) {
      const to = (change.detail as { to?: string } | null)?.to;
      if (to !== 'active' && to !== 'suspended') continue;
      const key = `${change.customerId}:${to}`;
      if (counted.has(key)) continue;
      counted.add(key);
      entry(change.customer.branchId)[to === 'active' ? 'activated' : 'suspended']++;
    }
    return [...branches.values()];
  }

  async dashboard(cities: string[], dealerIds: number[] = [], branchIds: number[] = [], days = 30) {
    const rangeDays = [7, 30, 90].includes(days) ? days : 30;
    const where: Prisma.CustomerWhereInput = cities.length ? { city: { in: cities } } : {};
    if (dealerIds.length) where.dealerId = { in: dealerIds };
    if (branchIds.length) where.branchId = { in: branchIds };
    const scope = this.customerScope(cities, dealerIds, branchIds);
    const connectionWhere: Prisma.ConnectionRequestWhereInput = {
      ...(cities.length ? { city: { in: cities } } : {}),
      ...(dealerIds.length ? { dealerId: { in: dealerIds } } : {}),
      ...(branchIds.length ? { branchId: { in: branchIds } } : {}),
    };
    const currentSpan = Prisma.raw(String(rangeDays - 1));
    const previousSpan = Prisma.raw(String(rangeDays * 2 - 1));
    const soon = new Date(Date.now() + 7 * 86_400_000);
    const [total, active, expired, suspended, online, openComplaints, byCity, joinedRows, previousRows, trafficRows, bounds, packageGroups, onlineCityRows, expiring, pendingApproval, awaitingPayment, pendingServiceRequests, complaintGroups, highFeedback] = await Promise.all([
      this.prisma.customer.count({ where }),
      this.prisma.customer.count({ where: { ...where, status: 'active' } }),
      this.prisma.customer.count({ where: { ...where, status: 'expired' } }),
      this.prisma.customer.count({ where: { ...where, status: 'suspended' } }),
      this.prisma.customer.count({
        where: { ...where, radiusSessions: { some: { stoppedAt: null, lastUpdateAt: { gte: new Date(Date.now() - 600_000) } } } },
      }),
      this.prisma.complaint.count({ where: { status: { not: 'closed' }, customer: where } }),
      this.prisma.customer.groupBy({ by: ['city', 'status'], where, _count: { _all: true } }),
      this.prisma.$queryRaw<Array<{ date: string; count: bigint }>>`
        SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS date, COUNT(*) AS count
        FROM customers
        WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ${currentSpan} DAY)
          AND created_at < DATE_ADD(CURDATE(), INTERVAL 1 DAY)
          AND ${scope}
        GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')`,
      this.prisma.$queryRaw<Array<{ date: string; count: bigint }>>`
        SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS date, COUNT(*) AS count
        FROM customers
        WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ${previousSpan} DAY)
          AND created_at < DATE_SUB(CURDATE(), INTERVAL ${currentSpan} DAY)
          AND ${scope}
        GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')`,
      this.prisma.$queryRaw<Array<{ date: string; downloadGb: unknown; uploadGb: unknown }>>`
        SELECT DATE_FORMAT(radius_usage.usage_date, '%Y-%m-%d') AS date,
          ROUND(SUM(radius_usage.output_octets) / 1073741824, 3) AS downloadGb,
          ROUND(SUM(radius_usage.input_octets) / 1073741824, 3) AS uploadGb
        FROM radius_usage
        INNER JOIN customers ON customers.id = radius_usage.customer_id
        WHERE radius_usage.usage_date >= DATE_SUB(CURDATE(), INTERVAL ${currentSpan} DAY)
          AND radius_usage.usage_date < DATE_ADD(CURDATE(), INTERVAL 1 DAY)
          AND ${scope}
        GROUP BY radius_usage.usage_date`,
      this.prisma.$queryRaw<Array<{ rangeStart: string; previousStart: string }>>`
        SELECT DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL ${currentSpan} DAY), '%Y-%m-%d') AS rangeStart,
          DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL ${previousSpan} DAY), '%Y-%m-%d') AS previousStart`,
      this.prisma.customer.groupBy({ by: ['packageId', 'status'], where, _count: { _all: true } }),
      this.prisma.$queryRaw<Array<{ city: string | null; count: bigint }>>`
        SELECT customers.city AS city, COUNT(DISTINCT customers.id) AS count
        FROM customers
        INNER JOIN radius_sessions ON radius_sessions.customer_id = customers.id
        WHERE radius_sessions.stopped_at IS NULL
          AND radius_sessions.last_update_at >= DATE_SUB(NOW(), INTERVAL 10 MINUTE)
          AND ${scope}
        GROUP BY customers.city`,
      this.prisma.customer.count({ where: { ...where, status: 'active', expiresAt: { gte: new Date(), lte: soon } } }),
      this.prisma.connectionRequest.count({ where: { ...connectionWhere, status: 'submitted' } }),
      this.prisma.connectionRequest.count({ where: { ...connectionWhere, status: 'approved', initialInvoiceId: { not: null }, activatedAt: null } }),
      this.prisma.serviceRequest.count({ where: { status: 'pending', customer: where } }),
      this.prisma.complaint.groupBy({ by: ['status'], where: { customer: where }, _count: { _all: true } }),
      this.prisma.complaint.count({ where: { status: { not: 'closed' }, sentimentPriority: 'high', customer: where } }),
    ]);
    const rangeStart = String(bounds[0]?.rangeStart ?? '').slice(0, 10);
    const previousStart = String(bounds[0]?.previousStart ?? '').slice(0, 10);
    const packageIds = [...new Set(packageGroups.map((row) => row.packageId).filter((id): id is number => id != null))];
    const packageRows = packageIds.length
      ? await this.prisma.package.findMany({
        where: { id: { in: packageIds } },
        select: { id: true, name: true, downloadKbps: true, uploadKbps: true, pricePkr: true, durationMonths: true },
      })
      : [];
    const packageById = new Map(packageRows.map((row) => [row.id, row]));
    const packages = new Map<number | null, { id: number | null; name: string; downloadMbps: number; uploadMbps: number; pricePkr: number; durationMonths: number; active: number; expired: number; suspended: number; total: number }>();
    for (const row of packageGroups) {
      const pkg = row.packageId != null ? packageById.get(row.packageId) : undefined;
      const entry = packages.get(row.packageId) ?? {
        id: row.packageId,
        name: pkg?.name ?? 'No package',
        downloadMbps: pkg ? Math.round(pkg.downloadKbps / 102.4) / 10 : 0,
        uploadMbps: pkg ? Math.round(pkg.uploadKbps / 102.4) / 10 : 0,
        pricePkr: pkg ? Number(pkg.pricePkr) : 0,
        durationMonths: pkg?.durationMonths ?? 0,
        active: 0, expired: 0, suspended: 0, total: 0,
      };
      const count = row._count._all;
      if (row.status === 'active' || row.status === 'expired' || row.status === 'suspended') entry[row.status] += count;
      entry.total += count;
      packages.set(row.packageId, entry);
    }
    const complaints = { open: 0, inProgress: 0, closed: 0 };
    for (const row of complaintGroups) {
      if (row.status === 'open') complaints.open = row._count._all;
      if (row.status === 'in_progress') complaints.inProgress = row._count._all;
      if (row.status === 'closed') complaints.closed = row._count._all;
    }
    return {
      total, active, expired, suspended, online, openComplaints, byCity,
      rangeDays, rangeStart, previousStart,
      joined: joinedRows.map((row) => ({ date: String(row.date).slice(0, 10), count: Number(row.count) })),
      joinedPrevious: previousRows.map((row) => ({ date: String(row.date).slice(0, 10), count: Number(row.count) })),
      traffic: trafficRows.map((row) => ({ date: String(row.date).slice(0, 10), downloadGb: Number(row.downloadGb) || 0, uploadGb: Number(row.uploadGb) || 0 })),
      packages: [...packages.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
      onlineByCity: onlineCityRows.map((row) => ({ city: row.city, count: Number(row.count) })),
      expiring, pendingApproval, awaitingPayment, pendingServiceRequests,
      complaints, highFeedback,
      asOf: new Date().toISOString(),
    };
  }

  async customers(query: any) {
    const requestedPage = Number(query.page);
    const requestedSize = Number(query.pageSize);
    const page = Number.isSafeInteger(requestedPage) ? Math.min(Math.max(requestedPage, 1), 1_000_000) : 1;
    const pageSize = Number.isSafeInteger(requestedSize) ? Math.min(Math.max(requestedSize, 1), 100) : 20;
    const where: Prisma.CustomerWhereInput = {};
    if (query.cities?.length) where.city = { in: query.cities };
    if (query.dealerIds?.length) where.dealerId = { in: query.dealerIds };
    if (query.ownership === 'wancom') where.dealerId = null;
    if (query.branchIds?.length) where.branchId = { in: query.branchIds };
    if (['active', 'expired', 'suspended'].includes(query.status)) where.status = query.status;
    const packageId = Number(query.packageId);
    if (Number.isInteger(packageId) && packageId > 0) where.packageId = packageId;
    if (query.online === '1') {
      where.radiusSessions = { some: { stoppedAt: null, lastUpdateAt: { gte: new Date(Date.now() - 600_000) } } };
    }
    if (query.expiring === '1') {
      where.status = 'active';
      where.expiresAt = { gte: new Date(), lte: new Date(Date.now() + 7 * 86_400_000) };
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(query.createdFrom || '')) {
      where.createdAt = { ...(where.createdAt as Prisma.DateTimeFilter | undefined), gte: new Date(`${query.createdFrom}T00:00:00+05:00`) };
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(query.createdTo || '')) {
      where.createdAt = { ...(where.createdAt as Prisma.DateTimeFilter | undefined), lt: new Date(`${query.createdTo}T00:00:00+05:00`) };
    }
    const exactCnic = normalizeCnic(query.search);
    if (query.search) where.OR = [
      { username: { contains: query.search } },
      { fullName: { contains: query.search } },
      { phone: { contains: query.search } },
      ...(exactCnic ? [{ cnicLookup: cnicLookup(exactCnic) }] : []),
    ];
    const [items, total] = await Promise.all([
      this.prisma.customer.findMany({
        where, include: { package: true, activeDiscount: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize,
      }),
      this.prisma.customer.count({ where }),
    ]);
    return { items: items.map(this.publicCustomer), total, page, pageSize, pages: Math.ceil(total / pageSize) };
  }

  async nextMonthBill(email: string, cities: string[], dealerIds: number[], branchIds: number[]) {
    if (!email) throw new BadRequestException('Customer email is required');
    const row = await this.prisma.customer.findFirst({
      where: {
        email,
        ...(cities.length ? { city: { in: cities } } : {}),
        ...(dealerIds.length ? { dealerId: { in: dealerIds } } : {}),
        ...(branchIds.length ? { branchId: { in: branchIds } } : {}),
      },
      select: {
        fullName: true, email: true, status: true, activeDiscount: true,
        package: { include: { discounts: { where: { isActive: true } } } },
        addons: { where: { status: 'active' }, include: { addonType: true } },
      },
    });
    if (!row) throw new NotFoundException('Customer not found for this email');
    const { packageMonthlyPkr, discountPkr, addOns, nextInvoicePkr } = this.billingSummary(row);
    return { customerName: row.fullName, email: row.email, packageName: row.package?.name, packageMonthlyPkr, discountPkr, addOns, nextInvoicePkr };
  }

  async customer(id: number) {
    const row = await this.prisma.customer.findUnique({
      where: { id }, include: { package: { include: { discounts: { where: { isActive: true } } } }, activeDiscount: true, addons: { include: { addonType: true } }, devices: true, complaints: true, history: { orderBy: { createdAt: 'desc' }, take: 50 }, serviceRequests: { include: { currentPackage: true, requestedPackage: true, addonType: true, discount: true }, orderBy: { requestedAt: 'desc' } } },
    });
    if (!row) throw new NotFoundException('Customer not found');
    const [connection, usage, radiusProfile] = await Promise.all([
      this.network.connection(id),
      this.network.usage(id),
      this.prisma.radiusProfile.findUnique({ where: { customerId: id }, select: { staticIp: true, mac: true } }),
    ]);
    return { ...this.publicCustomer(row), ...connection, radiusProfile, addons: row.addons, devices: row.devices, complaints: row.complaints, usage, history: row.history, serviceRequests: row.serviceRequests, billing: this.billingSummary(row) };
  }

  async createCustomer(body: any) {
    this.require(body.fullName, 'fullName');
    this.require(body.password, 'password');
    this.require(body.city, 'city');
    this.require(body.cnic, 'cnic');
    this.require(body.phone, 'phone');
    this.require(body.email, 'email');
    this.require(body.packageId, 'packageId');
    this.require(body.branchId, 'branchId');
    this.require(body.areaId, 'areaId');
    if (String(body.password).length < 6) throw new BadRequestException('Password must be at least 6 characters');
    const identity = customerIdentity(body.email);
    const cnic = requireCnic(body.cnic);
    const phone = requirePhone(body.phone, true);
    if (!['Islamabad', 'Karachi', 'Rawalpindi'].includes(body.city)) throw new BadRequestException('City must be Islamabad, Karachi or Rawalpindi');

    const dealerId = body.dealerId == null ? null : Number(body.dealerId);
    const branchId = Number(body.branchId);
    const areaId = Number(body.areaId);
    if (![branchId, areaId].every((value) => Number.isSafeInteger(value) && value > 0) || (dealerId !== null && (!Number.isSafeInteger(dealerId) || dealerId <= 0))) {
      throw new BadRequestException('Branch and area IDs must be positive integers; a dealer ID is only used for dealer-managed customers');
    }
    if (dealerId === null) throw new BadRequestException('Submit a connection application for new WANCOM customers');
    const status = this.status(body.status);
    const passwordHash = await bcrypt.hash(body.password, 10);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const pkg = await lockPackage(tx, Number(body.packageId));
        if (!pkg?.isActive || pkg.retiredAt) throw new BadRequestException('Select a package available to new customers');
        const expiresAt = body.expiresAt ? new Date(body.expiresAt) : new Date();
        if (!body.expiresAt) expiresAt.setDate(expiresAt.getDate() + (status === 'active' ? (pkg.durationMonths || 1) * 30 : -1));
        await assertAvailableIdentity(tx, identity);
        const customer = await tx.customer.create({
          data: {
            ...identity,
            passwordHash,
            fullName: String(body.fullName).trim(),
            firstName: body.firstName || null,
            lastName: body.lastName || null,
            ...customerCnic(cnic),
            phone,
            address: body.address || null,
            city: body.city,
            dealerId,
            branchId,
            areaId,
            packageId: pkg.id,
            status,
            expiresAt,
            isOnline: false,
          },
          include: { package: true, activeDiscount: true },
        });
        await tx.customerHistory.create({
          data: {
            customerId: customer.id,
            action: 'created',
            detail: {
              source: 'admin_service',
              actorId: body.actorId,
              managerId: body.managerId ? Number(body.managerId) : null,
              managerName: body.managerName || null,
              packageId: pkg.id,
              packageName: pkg.name,
              downloadKbps: pkg.downloadKbps,
              dealerId,
              branchId,
              areaId,
            },
          },
        });
        return this.publicCustomer(customer);
      });
    } catch (error: any) {
      if (error?.code === 'P2002') throw identityConflict();
      throw error;
    }
  }

  async updateCustomer(id: number, body: any) {
    await this.assertCustomer(id);
    const allowed: any = {};
    if (['city', 'dealerId', 'branchId', 'areaId', 'packageId'].some((key) => body[key] !== undefined)) {
      await this.assertActivationComplete(id);
    }
    for (const key of ['fullName', 'firstName', 'lastName', 'address', 'city']) if (body[key] !== undefined) allowed[key] = body[key];
    if (body.phone !== undefined) allowed.phone = optionalPhone(body.phone);
    for (const key of ['dealerId', 'branchId', 'areaId']) if (body[key] !== undefined) allowed[key] = body[key] ? Number(body[key]) : null;
    if (body.cnic !== undefined) Object.assign(allowed, customerCnic(body.cnic === null || body.cnic === '' ? null : requireCnic(body.cnic)));
    if (body.email !== undefined) allowed.email = body.email == null || body.email === '' ? null : customerIdentity(body.email).email;
    if (body.packageId !== undefined) {
      allowed.packageId = body.packageId ? Number(body.packageId) : null;
    }
    return this.prisma.$transaction(async (tx) => {
      if (allowed.packageId != null) {
        await tx.$queryRaw`SELECT id FROM customers WHERE id = ${id} FOR UPDATE`;
        const pkg = await lockPackage(tx, allowed.packageId);
        const current = await tx.customer.findUnique({ where: { id }, select: { packageId: true } });
        if (!pkg || (current?.packageId !== pkg.id && (!pkg.isActive || pkg.retiredAt))) {
          throw new BadRequestException('Select a package available to new subscribers');
        }
      }
      const customer = await tx.customer.update({ where: { id }, data: allowed, include: { package: true, activeDiscount: true } });
      const { cnic, cnicLookup, ...history } = allowed;
      await tx.customerHistory.create({ data: { customerId: id, action: 'updated', detail: { ...history, ...(body.cnic !== undefined ? { cnicChanged: true } : {}), actorId: body.actorId } } });
      return this.publicCustomer(customer);
    });
  }

  async updateStatus(id: number, body: any) {
    const before = await this.assertCustomer(id);
    const status = this.status(body.status);
    if (status === 'active') await this.assertActivationComplete(id);
    const customer = await this.prisma.customer.update({ where: { id }, data: { status }, include: { package: true, activeDiscount: true } });
    await this.prisma.customerHistory.create({ data: { customerId: id, action: 'status_changed', detail: { from: before.status, to: status, reason: body.reason || null, actorId: body.actorId } } });
    if (status !== 'active') await this.network.disconnect(id);
    return this.publicCustomer(customer);
  }

  provisionNetwork(id: number, body: Parameters<NetworkService['provision']>[1]) {
    return this.network.provision(id, body);
  }

  async deleteCustomer(id: number) {
    await this.assertCustomer(id);
    await this.prisma.customer.delete({ where: { id } });
    return { ok: true };
  }

  packages(includeInactive = false) {
    return this.prisma.package.findMany({
      where: includeInactive ? {} : offeredPackage,
      include: { discounts: { orderBy: { createdAt: 'desc' } }, _count: { select: { customers: true } } },
      orderBy: { pricePkr: 'asc' },
    });
  }

  createPackage(body: any) {
    this.validatePackage(body);
    return this.prisma.package.create({ data: {
      name: body.name.trim(), downloadKbps: Number(body.downloadKbps), uploadKbps: Number(body.uploadKbps),
      pricePkr: Number(body.pricePkr), installationFeePkr: Number(body.installationFeePkr || 0),
      durationMonths: Number(body.durationMonths || 1), isActive: body.isActive ?? true,
    } });
  }

  async updatePackage(id: number, body: any) {
    const existing = await this.prisma.package.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Package not found');
    if (existing.retiredAt) throw new ConflictException('A retired package can no longer be edited or reopened');
    const data: any = {};
    for (const key of ['name', 'downloadKbps', 'uploadKbps', 'pricePkr', 'installationFeePkr', 'durationMonths', 'isActive']) if (body[key] !== undefined) data[key] = body[key];
    if (data.name) data.name = data.name.trim();
    for (const key of ['downloadKbps', 'uploadKbps', 'pricePkr', 'installationFeePkr', 'durationMonths']) if (data[key] !== undefined) data[key] = Number(data[key]);
    try {
      return await this.prisma.package.update({ where: { id, retiredAt: null }, data });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException('A retired package can no longer be edited or reopened');
      }
      throw error;
    }
  }

  retirePackage(id: number) {
    return this.prisma.$transaction(async (tx) => {
      const pkg = await lockPackage(tx, id);
      if (!pkg) throw new NotFoundException('Package not found');
      if (pkg.retiredAt) return { id, changed: false, queued: 0, skipped: 0 };

      await tx.package.update({ where: { id }, data: { retiredAt: new Date() } });
      const subscribers = await tx.customer.findMany({ where: { packageId: id }, select: { id: true, email: true } });
      const notices = subscribers.filter((customer) => hasDeliveryAddress(customer.email))
        .map((customer) => ({ packageId: id, customerId: customer.id }));
      if (notices.length) await tx.packageRetirementNotice.createMany({ data: notices });
      return { id, changed: true, queued: notices.length, skipped: subscribers.length - notices.length };
    });
  }

  addonTypes(includeInactive = false) {
    return this.prisma.addonType.findMany({ where: includeInactive ? {} : { isActive: true }, orderBy: { name: 'asc' } });
  }

  createAddon(body: any) {
    this.require(body.code, 'code'); this.require(body.name, 'name');
    return this.prisma.addonType.create({ data: { code: body.code.trim().toLowerCase(), name: body.name.trim(), description: body.description || null, pricePkr: Number(body.pricePkr || 0), isActive: body.isActive ?? true } });
  }

  updateAddon(code: string, body: any) {
    const data: any = {};
    for (const key of ['name', 'description', 'pricePkr', 'isActive']) if (body[key] !== undefined) data[key] = key === 'pricePkr' ? Number(body[key]) : body[key];
    return this.prisma.addonType.update({ where: { code }, data });
  }

  async deleteAddon(code: string) {
    const { count } = await this.prisma.addonType.deleteMany({
      where: { code, addons: { none: {} }, requests: { none: {} } },
    });
    if (count) return { deleted: true };
    if (await this.prisma.addonType.findUnique({ where: { code }, select: { code: true } })) {
      throw new ConflictException('This add-on is linked to a customer or service request. Disable it from Edit to stop new requests.');
    }
    return { deleted: false };
  }

  discounts() {
    return this.prisma.packageDiscount.findMany({ include: { package: true, _count: { select: { customers: true } } }, orderBy: { createdAt: 'desc' } });
  }

  createDiscount(body: any) {
    this.require(body.name, 'name');
    if (!['percentage', 'fixed'].includes(body.type)) throw new BadRequestException('Invalid discount type');
    const value = Number(body.value); if (!(value > 0) || (body.type === 'percentage' && value > 100)) throw new BadRequestException('Invalid discount value');
    return this.prisma.packageDiscount.create({ data: {
      packageId: Number(body.packageId), name: body.name.trim(), type: body.type, value,
      startsAt: body.startsAt ? new Date(body.startsAt) : null, endsAt: body.endsAt ? new Date(body.endsAt) : null, isActive: body.isActive ?? true,
    }, include: { package: true } });
  }

  updateDiscount(id: number, body: any) {
    const data: any = {};
    for (const key of ['name', 'type', 'value', 'startsAt', 'endsAt', 'isActive']) if (body[key] !== undefined) data[key] = body[key];
    if (data.value !== undefined) data.value = Number(data.value);
    if (data.startsAt) data.startsAt = new Date(data.startsAt); if (data.endsAt) data.endsAt = new Date(data.endsAt);
    return this.prisma.packageDiscount.update({ where: { id }, data, include: { package: true } });
  }

  async deleteDiscount(id: number) {
    if (!Number.isSafeInteger(id) || id < 1) throw new BadRequestException('Invalid discount ID');
    const { count } = await this.prisma.packageDiscount.deleteMany({
      where: { id, customers: { none: {} }, requests: { none: {} } },
    });
    if (count) return { deleted: true };
    if (await this.prisma.packageDiscount.findUnique({ where: { id }, select: { id: true } })) {
      throw new ConflictException('This discount is linked to a customer or service request.');
    }
    return { deleted: false };
  }

  async serviceRequests(query: any) {
    const where: Prisma.ServiceRequestWhereInput = {};
    if (query.status && ['pending', 'approved', 'rejected'].includes(query.status)) where.status = query.status;
    if (query.cities?.length || query.dealerIds?.length || query.branchIds?.length) where.customer = {
      ...(query.cities?.length ? { city: { in: query.cities } } : {}),
      ...(query.dealerIds?.length ? { dealerId: { in: query.dealerIds } } : {}),
      ...(query.branchIds?.length ? { branchId: { in: query.branchIds } } : {}),
    };
    const requests = await this.prisma.serviceRequest.findMany({
      where, include: { customer: { select: { id: true, username: true, fullName: true, city: true, status: true, cnic: true, phone: true, email: true, packageId: true } }, currentPackage: true, requestedPackage: true, addonType: true, discount: true },
      orderBy: { requestedAt: 'desc' }, take: 300,
    });
    return requests.map((request) => ({ ...request, customer: { ...request.customer, cnic: decryptCnic(request.customer.cnic, 'customer') } }));
  }

  async processServiceRequest(id: number, body: any) {
    if (!['approved', 'rejected'].includes(body.status)) throw new BadRequestException('Status must be approved or rejected');
    const request = await this.prisma.serviceRequest.findUnique({ where: { id }, include: { customer: true, requestedPackage: true, addonType: true } });
    if (!request) throw new NotFoundException('Service request not found');
    if (request.status !== 'pending') throw new BadRequestException('Request was already processed');
    if (body.status === 'approved') await this.assertActivationComplete(request.customerId);
    if (body.status === 'rejected') {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.serviceRequest.updateMany({ where: { id, status: 'pending' }, data: { status: 'rejected', staffNote: body.staffNote || null, processedByStaffId: Number(body.actorId), processedAt: new Date() } });
        if (!updated.count) throw new ConflictException('Request was already processed');
        if (request.type === 'addon' && request.addonCode) await tx.customerAddon.updateMany({ where: { customerId: request.customerId, addonCode: request.addonCode, status: 'pending' }, data: { status: 'cancelled' } });
        await tx.customerHistory.create({ data: { customerId: request.customerId, action: 'request_rejected', detail: { requestId: id, type: request.type, actorId: body.actorId, note: body.staffNote } } });
      });
      return { ok: true, status: 'rejected' };
    }

    const selectedPackageId = body.packageId ? Number(body.packageId) : request.requestedPackageId || request.currentPackageId;
    const discountId = body.discountId ? Number(body.discountId) : null;
    const discount = discountId ? await this.prisma.packageDiscount.findUnique({ where: { id: discountId } }) : null;
    if (discount && discount.packageId !== selectedPackageId) throw new BadRequestException('Discount does not belong to the selected package');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM service_requests WHERE id = ${id} FOR UPDATE`;
      const currentRequest = await tx.serviceRequest.findUnique({ where: { id }, select: { status: true } });
      if (currentRequest?.status !== 'pending') throw new ConflictException('Request was already processed');
      if (request.type === 'addon' && request.addonCode) {
        const expiresAt = new Date(); expiresAt.setMonth(expiresAt.getMonth() + 1);
        await tx.customerAddon.upsert({ where: { customerId_addonCode: { customerId: request.customerId, addonCode: request.addonCode } }, create: { customerId: request.customerId, addonCode: request.addonCode, status: 'active', startedAt: new Date(), expiresAt }, update: { status: 'active', startedAt: new Date(), expiresAt } });
        await tx.customerHistory.create({ data: { customerId: request.customerId, action: 'addon_changed', detail: { requestId: id, addonCode: request.addonCode, status: 'active', actorId: body.actorId } } });
      } else if (request.type !== 'addon') {
        await tx.$queryRaw`SELECT id FROM customers WHERE id = ${request.customerId} FOR UPDATE`;
        const pkg = selectedPackageId ? await lockPackage(tx, selectedPackageId) : null;
        if (!pkg) throw new BadRequestException('A valid package is required');
        const customer = await tx.customer.findUniqueOrThrow({ where: { id: request.customerId } });
        const renewsCurrent = request.type === 'renewal' && customer.packageId === pkg.id;
        if (!renewsCurrent && (!pkg.isActive || pkg.retiredAt)) {
          throw new ConflictException('The selected package is no longer available for plan changes');
        }
        const base = customer.expiresAt && customer.expiresAt > new Date() && request.type === 'renewal' ? new Date(customer.expiresAt) : new Date();
        base.setMonth(base.getMonth() + pkg.durationMonths);
        await tx.customer.update({ where: { id: request.customerId }, data: { packageId: pkg.id, activeDiscountId: discountId, status: 'active', expiresAt: base } });
        await tx.customerHistory.create({ data: { customerId: request.customerId, action: 'package_changed', detail: { requestId: id, type: request.type, packageId: pkg.id, packageName: pkg.name, discountId, actorId: body.actorId } } });
        if (discount) await tx.customerHistory.create({ data: { customerId: request.customerId, action: 'discount_applied', detail: { requestId: id, discountId: discount.id, name: discount.name, type: discount.type, value: Number(discount.value) } } });
      }
      await tx.serviceRequest.update({ where: { id }, data: { status: 'approved', requestedPackageId: selectedPackageId, discountId, staffNote: body.staffNote || null, processedByStaffId: Number(body.actorId), processedAt: new Date() } });
      await tx.customerHistory.create({ data: { customerId: request.customerId, action: 'request_approved', detail: { requestId: id, type: request.type, actorId: body.actorId } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    return { ok: true, status: 'approved' };
  }

  async complaints(query: any) {
    const where: Prisma.ComplaintWhereInput = {};
    if (query.status && ['open', 'in_progress', 'closed'].includes(query.status)) where.status = query.status;
    if (query.cities?.length || query.dealerIds?.length || query.branchIds?.length) where.customer = {
      ...(query.cities?.length ? { city: { in: query.cities } } : {}),
      ...(query.dealerIds?.length ? { dealerId: { in: query.dealerIds } } : {}),
      ...(query.branchIds?.length ? { branchId: { in: query.branchIds } } : {}),
    };
    if (query.sentiment && ['negative', 'neutral', 'positive'].includes(query.sentiment)) where.sentimentLabel = query.sentiment;
    if (query.priority && ['HIGH', 'NORMAL', 'LOW'].includes(query.priority)) where.sentimentPriority = query.priority;
    if (query.topic && ['billing', 'slow_speed', 'outage', 'technician', 'package', 'support', 'other'].includes(query.topic)) where.sentimentTopic = query.topic;
    if (query.feedbackType && ['overall', 'service', 'package', 'technician'].includes(query.feedbackType)) where.feedbackType = query.feedbackType;
    const rows = await this.prisma.complaint.findMany({ where, include: { customer: { select: { id: true, username: true, fullName: true, city: true, dealerId: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
    const rank: Record<string, number> = { HIGH: 0, NORMAL: 1, LOW: 2 };
    return rows.sort((a, b) => (rank[a.sentimentPriority || 'NORMAL'] ?? 1) - (rank[b.sentimentPriority || 'NORMAL'] ?? 1) || b.createdAt.getTime() - a.createdAt.getTime());
  }

  async updateComplaintStatus(id: number, status: any) {
    if (!['open', 'in_progress', 'closed'].includes(status)) throw new BadRequestException('Invalid feedback status');
    const existing = await this.prisma.complaint.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Feedback not found');
    return this.prisma.complaint.update({ where: { id }, data: { status, closedAt: status === 'closed' ? new Date() : null } });
  }

  private async assertActivationComplete(id: number) {
    const awaitingPayment = await this.prisma.connectionRequest.findFirst({ where: { customerId: id, activatedAt: null } });
    if (awaitingPayment) throw new ConflictException('New connections require full payment of their initial invoice before activation or package changes');
  }

  private async assertCustomer(id: number) {
    if (!Number.isInteger(id)) throw new BadRequestException('Invalid customer id');
    const customer = await this.prisma.customer.findUnique({ where: { id } });
    if (!customer) throw new NotFoundException('Customer not found');
    return customer;
  }
  private validatePackage(body: any) {
    this.require(body.name, 'name');
    for (const key of ['downloadKbps', 'uploadKbps', 'pricePkr']) if (!(Number(body[key]) > 0)) throw new BadRequestException(`${key} must be greater than zero`);
    if (Number(body.installationFeePkr || 0) < 0) throw new BadRequestException('installationFeePkr cannot be negative');
  }
  private status(value: any): CustomerStatus {
    if (!['active', 'expired', 'suspended'].includes(value || 'expired')) throw new BadRequestException('Invalid status');
    return (value || 'expired') as CustomerStatus;
  }
  private require(value: any, name: string) { if (!value) throw new BadRequestException(`${name} is required`); }
  private billingSummary(customer: any) {
    const packageMonthlyPkr = Number(customer.package?.pricePkr ?? 0);
    const assigned = customer.activeDiscount?.packageId === customer.package?.id ? customer.activeDiscount : null;
    const discount = packageDiscount(packageMonthlyPkr, customer.package?.discounts ?? [], assigned);
    const savings = discountPaisa(packageMonthlyPkr, discount);
    const discountPkr = savings / 100;
    const netPackagePkr = (Math.round(packageMonthlyPkr * 100) - savings) / 100;
    const addOns = (customer.addons ?? []).filter((item: any) => item.status === 'active').map((item: any) => ({
      code: item.addonCode, name: item.addonType.name, monthlyPkr: Number(item.addonType.pricePkr),
    }));
    const addOnsMonthlyPkr = addOns.reduce((total: number, item: any) => total + item.monthlyPkr, 0);
    const nextInvoicePkr = netPackagePkr + addOnsMonthlyPkr;
    return {
      packageMonthlyPkr, discountPkr, netPackagePkr, addOns, addOnsMonthlyPkr,
      installationFeePkr: 0,
      installationFeeNote: 'Existing subscriber — installation fee is not charged.',
      nextInvoicePkr,
      currentlyDuePkr: customer.status === 'expired' ? nextInvoicePkr : 0,
    };
  }
  private publicCustomer = (customer: any) => {
    const { passwordHash, cnicLookup, cnic, ...safe } = customer;
    return { ...safe, cnic: decryptCnic(cnic ?? null, 'customer'), billingStatus: customer.status === 'active' ? 'paid' : 'unpaid' };
  };

  private customerScope(cities: string[], dealerIds: number[], branchIds: number[]) {
    const parts: Prisma.Sql[] = [Prisma.sql`1 = 1`];
    if (cities.length) parts.push(Prisma.sql`customers.city IN (${Prisma.join(cities)})`);
    if (dealerIds.length) parts.push(Prisma.sql`customers.dealer_id IN (${Prisma.join(dealerIds)})`);
    if (branchIds.length) parts.push(Prisma.sql`customers.branch_id IN (${Prisma.join(branchIds)})`);
    return Prisma.join(parts, ' AND ');
  }
}
