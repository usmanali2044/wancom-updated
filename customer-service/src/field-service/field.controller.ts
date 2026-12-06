import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, NotFoundException, Param, ParseIntPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { InternalServiceGuard } from '../internal-admin/internal-service.guard';
import { hasDeliveryAddress, MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { requiredText, requireState, serviceTime } from './shift-state';

function conflict(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ConflictException('An active request or reservation already exists. Refresh and try again.');
  }
  throw error;
}

@Controller('api/customer/me')
@UseGuards(JwtAuthGuard)
export class CustomerFieldController {
  constructor(private readonly db: PrismaService) {}

  @Get('connection-shifts')
  shifts(@Req() req: any) {
    return this.db.connectionShift.findMany({ where: { customerId: req.user.sub }, orderBy: { id: 'desc' }, take: 30 });
  }

  @Post('connection-shifts')
  submit(@Req() req: any, @Body() body: Record<string, unknown>) {
    const customerId: number = req.user.sub;
    return this.db.connectionShift.create({ data: { customerId, activeCustomerId: customerId,
      address: requiredText(body?.address, 255, 'New address'),
      reason: requiredText(body?.reason, 500, 'Reason') } }).catch(conflict);
  }

  @Patch('connection-shifts/:id/appointment')
  async requestTime(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>) {
    const requestedSlotAt = serviceTime(body?.slot, true);
    const changed = await this.db.connectionShift.updateMany({
      where: { id, customerId: req.user.sub, state: 'scheduled', slotAt: { gt: new Date(), not: requestedSlotAt } },
      data: { requestedSlotAt },
    });
    if (!changed.count) throw new ConflictException('Choose a different time for your upcoming appointment');
    return { requestedSlotAt };
  }

  @Get('area-service-status')
  async notices(@Req() req: any) {
    const customer = await this.db.customer.findUnique({ where: { id: req.user.sub }, select: { branchId: true, areaId: true } });
    if (!customer?.branchId) return { covered: false, items: [] };
    return { covered: true, items: await this.db.areaServiceNotice.findMany({
      where: { branchId: customer.branchId, resolvedAt: null,
        OR: [{ areaId: null }, ...(customer.areaId ? [{ areaId: customer.areaId }] : [])] },
      orderBy: { updatedAt: 'desc' }, take: 20,
    }) };
  }
}

@Controller('internal/admin/field-service')
@UseGuards(InternalServiceGuard)
export class StaffFieldController {
  constructor(private readonly db: PrismaService, private readonly mail: MailService) {}

  private staffScope(role: string | undefined, branches: string | undefined) {
    if (role === 'admin' || role === 'super_admin') return null;
    if (role !== 'manager') throw new ForbiddenException('Field service requires an authorized staff role');
    return (branches || '').split(',').map(Number).filter((id) => Number.isSafeInteger(id) && id > 0);
  }

  @Get('shifts')
  shifts(@Headers('x-field-role') role?: string, @Headers('x-field-branches') branches?: string) {
    const scope = this.staffScope(role, branches);
    return this.db.connectionShift.findMany({ where: scope ? { destinationBranchId: { in: scope } } : {},
      orderBy: [{ activeCustomerId: 'desc' }, { id: 'desc' }], take: 200,
      include: { customer: { select: { fullName: true, address: true, city: true, branchId: true } } } });
  }

  @Patch('shifts/:id')
  async action(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>,
    @Headers('x-field-role') role?: string, @Headers('x-field-branches') branches?: string) {
    const scope = this.staffScope(role, branches);
    if (scope ? body?.action === 'assign' : body?.action !== 'assign') {
      throw new ForbiddenException(scope ? 'Branch assignment requires Admin or Super Admin' : 'Assigned branch managers handle shift requests');
    }
    const row = await this.db.connectionShift.findFirst({ where: { id, ...(scope ? { destinationBranchId: { in: scope } } : {}) }, include: { customer: { select: { email: true, dealerId: true } } } });
    if (!row) throw new NotFoundException('Shift request not found');
    const now = new Date();
    const data: Prisma.ConnectionShiftUpdateManyMutationInput = {};
    switch (body?.action) {
      case 'assign':
        requireState(row.state, 'submitted');
        if (!Number.isSafeInteger(body.branchId) || Number(body.branchId) <= 0) {
          throw new BadRequestException('Select an active branch');
        }
        data.destinationBranchId = Number(body.branchId);
        break;
      case 'accept': {
        requireState(row.state, 'submitted');
        const { branchId, areaId, city } = body;
        if (branchId !== row.destinationBranchId) throw new ForbiddenException('The service area must be in the assigned branch');
        if (body.dealerId !== row.customer.dealerId) throw new BadRequestException('The destination must be served by the same billing operator');
        if (!Number.isSafeInteger(branchId) || Number(branchId) <= 0 ||
            (!Number.isSafeInteger(areaId) || Number(areaId) <= 0)) {
          throw new BadRequestException('Select a destination branch and service area');
        }
        Object.assign(data, { state: 'accepted', acceptedAt: now, destinationBranchId: branchId,
          destinationAreaId: areaId, destinationCity: requiredText(city, 60, 'City') });
        break;
      }
      case 'reject':
        requireState(row.state, 'submitted', 'accepted', 'inspected');
        Object.assign(data, { state: 'rejected', activeCustomerId: null, decisionNote: requiredText(body.note, 255, 'Decision reason') });
        break;
      case 'inspect':
        requireState(row.state, 'accepted');
        Object.assign(data, { state: 'inspected', inspectedAt: now });
        break;
      case 'schedule': {
        requireState(row.state, 'inspected', 'scheduled');
        const slotAt = serviceTime(body.slot, true);
        Object.assign(data, { state: 'scheduled', slotAt, requestedSlotAt: null,
          slotKey: row.destinationBranchId + ':' + slotAt.toISOString(), emailStatus: 'pending' });
        break;
      }
      case 'keep':
        requireState(row.state, 'scheduled');
        data.requestedSlotAt = null;
        break;
      case 'complete':
        requireState(row.state, 'scheduled');
        if (!row.slotAt) throw new ConflictException('Schedule the installation appointment first');
        Object.assign(data, { state: 'completed', completedAt: now, activeCustomerId: null, slotKey: null, requestedSlotAt: null });
        break;
      case 'retry-email':
        requireState(row.state, 'scheduled');
        if (row.emailStatus !== 'failed' && !(row.emailStatus === 'pending' && Date.now() - +row.updatedAt > 60_000)) {
          throw new ConflictException('Email delivery has not failed or timed out');
        }
        data.emailStatus = 'pending';
        break;
      default:
        throw new BadRequestException('Invalid shift action');
    }
    await this.db.$transaction(async (tx) => {
      const where = body.action === 'complete'
        ? { id, state: row.state, slotAt: row.slotAt, destinationBranchId: row.destinationBranchId }
        : { id, state: row.state, updatedAt: row.updatedAt, requestedSlotAt: row.requestedSlotAt, destinationBranchId: row.destinationBranchId };
      const changed = await tx.connectionShift.updateMany({ where, data });
      if (!changed.count) throw new ConflictException('The request changed. Refresh it and try again.');
      if (body.action === 'complete') {
        await tx.customer.update({ where: { id: row.customerId }, data: { address: row.address,
          branchId: row.destinationBranchId, areaId: row.destinationAreaId, city: row.destinationCity } });
      }
    }).catch(conflict);
    if (data.emailStatus === 'pending') {
      const slot = data.slotAt instanceof Date ? data.slotAt : row.slotAt!;
      void this.notify(id, slot, row.customer.email);
    }
    return this.db.connectionShift.findUnique({ where: { id } });
  }

  private async notify(id: number, slot: Date, email: string | null) {
    const time = new Intl.DateTimeFormat('en-PK', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Karachi' }).format(slot);
    const message = 'WANCOM has scheduled installation for connection shift request #' + id + ' on ' + time +
      ' Pakistan time. Open Connection Shift Request in the WANCOM app to view the appointment or request a different time.';
    let emailStatus = 'failed';
    try {
      if (hasDeliveryAddress(email)) {
        const result = await this.mail.send(email.trim(), 'WANCOM installation appointment', '<p>' + message + '</p>', message);
        if (result.accepted?.length) emailStatus = 'sent';
      }
    } catch { /* MailService records the failure. Staff can retry. */ }
    await this.db.connectionShift.updateMany({ where: { id, slotAt: slot, emailStatus: 'pending' }, data: { emailStatus } })
      .catch(() => undefined);
  }

  @Get('notices')
  notices(@Headers('x-field-role') role?: string, @Headers('x-field-branches') branches?: string) {
    const scope = this.staffScope(role, branches);
    return this.db.areaServiceNotice.findMany({ where: scope ? { branchId: { in: scope } } : {}, orderBy: { updatedAt: 'desc' }, take: 200 });
  }

  @Post('notices')
  publish(@Body() body: Record<string, unknown>,
    @Headers('x-field-role') role?: string, @Headers('x-field-branches') branches?: string) {
    const scope = this.staffScope(role, branches);
    if (!['maintenance', 'outage'].includes(String(body?.kind)) || !Number.isSafeInteger(body?.branchId) || Number(body.branchId) <= 0) {
      throw new BadRequestException('Choose a valid service notice type and branch');
    }
    const branchId = Number(body.branchId);
    const areaId = body.areaId == null ? null : body.areaId;
    if (scope && !scope.includes(branchId)) throw new ForbiddenException('Branch is outside your assignment');
    if ((scope || areaId !== null) && (!Number.isSafeInteger(areaId) || Number(areaId) <= 0)) {
      throw new BadRequestException('Choose a valid service area');
    }
    return this.db.areaServiceNotice.create({ data: {
      branchId, areaId: areaId === null ? null : Number(areaId),
      kind: String(body.kind), ...this.noticeContent(body),
    } });
  }

  @Patch('notices/:id')
  async updateNotice(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>,
    @Headers('x-field-role') role?: string, @Headers('x-field-branches') branches?: string) {
    const scope = this.staffScope(role, branches);
    const where = { id, ...(scope ? { branchId: { in: scope }, areaId: { not: null } } : {}) };
    const notice = await this.db.areaServiceNotice.findFirst({ where, select: { id: true } });
    if (!notice) throw new NotFoundException('Service notice not found or outside your assigned areas');
    const data = body?.resolve === true ? { resolvedAt: new Date() } : this.noticeContent(body);
    const result = await this.db.areaServiceNotice.updateMany({ where: { ...where, resolvedAt: null }, data });
    if (!result.count) throw new ConflictException('This service notice is no longer open');
    return this.db.areaServiceNotice.findUnique({ where: { id } });
  }

  private noticeContent(body: Record<string, unknown>) {
    const startsAt = serviceTime(body?.startsAt);
    const estimatedRestoreAt = body?.estimatedRestoreAt ? serviceTime(body.estimatedRestoreAt) : null;
    if (estimatedRestoreAt && estimatedRestoreAt <= startsAt) throw new BadRequestException('Restoration estimate must be after the start');
    return { title: requiredText(body?.title, 100, 'Title'), message: requiredText(body?.message, 500, 'Message'), startsAt, estimatedRestoreAt };
  }
}
