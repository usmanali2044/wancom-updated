import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SupportTicket } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { Category, fallback, Turn, triage } from './triage';

type Message = { text: string; key: string };
type Job = { supportTicketId: number; jobNumber: string; status: string; queueReason?: string; scheduledAt?: string; technician?: { name: string; employeeCode: string } };
const reference = (id: number) => 'WC-' + String(id).padStart(6, '0');
const conversation = (row: SupportTicket) => row.messages as Turn[];
const visibleTurns = (row: SupportTicket) => conversation(row).map(({ role, content, staff }) => ({ role, content, staff }));

@Injectable()
export class SupportService {
  constructor(private readonly db: PrismaService) {}

  private async own(customerId: number, id: number) {
    const row = await this.db.supportTicket.findFirst({ where: { id, customerId } });
    if (!row) throw new NotFoundException('Ticket not found');
    return row;
  }

  private async field(path: string, data: unknown): Promise<Job[] | null> {
    const base = process.env.ADMIN_SERVICE_URL;
    const key = process.env.INTERNAL_SERVICE_SECRET;
    if (!base || !key) return null;
    try {
      const response = await fetch(base + '/internal/technician-dispatch/' + path, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4500),
        headers: { 'Content-Type': 'application/json', 'x-service-secret': key }, body: JSON.stringify(data),
      });
      if (response.ok) return await response.json() as Job[];
    } catch { /* Existing tickets remain readable during dispatch downtime. */ }
    return null;
  }

  private show(row: SupportTicket, job?: Job, fieldUnavailable = false) {
    return {
      id: row.id, number: reference(row.id), subject: row.subject, category: row.category,
      state: row.status === 'visit_requested' ? job && job.status !== 'cancelled' ? job.status : 'awaiting_assignment' : row.status,
      fieldUnavailable, jobNumber: job?.jobNumber, rating: row.rating, createdAt: row.createdAt, updatedAt: row.updatedAt,
      queueReason: job?.queueReason, technician: job?.technician, scheduledAt: job?.scheduledAt,
    };
  }

  async list(customerId: number) {
    const rows = await this.db.supportTicket.findMany({ where: { customerId }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 40 });
    const ids = rows.filter((row) => row.status === 'visit_requested').map((row) => row.id);
    const jobs = ids.length ? await this.field('status', { ids }) : [];
    return rows.map((row) => this.show(row, jobs?.find((job) => job.supportTicketId === row.id), jobs === null && ids.includes(row.id)));
  }

  async get(customerId: number, id: number) {
    const row = await this.own(customerId, id);
    const jobs = row.status === 'visit_requested' ? await this.field('status', { ids: [id] }) : [];
    return { ...this.show(row, jobs?.[0], jobs === null), messages: visibleTurns(row) };
  }

  async create(customerId: number, body: Message) {
    const text = body.text.trim();
    const turns: Turn[] = [{ role: 'user', content: text, key: body.key }];
    const existing = await this.db.supportTicket.findUnique({ where: { customerId_requestKey: { customerId, requestKey: body.key } } });
    if (existing) return this.get(customerId, existing.id);
    const recent = await this.db.supportTicket.count({ where: { customerId, createdAt: { gte: new Date(Date.now() - 3600000) } } });
    if (recent >= 12) throw new HttpException('Too many new tickets. Continue an existing conversation or try again later.', 429);
    let row: SupportTicket;
    try {
      row = await this.db.supportTicket.create({
        data: { customerId, requestKey: body.key, subject: text.replace(/\s+/g, ' ').slice(0, 140), category: fallback(turns).category, messages: turns },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const existing = await this.db.supportTicket.findUniqueOrThrow({ where: { customerId_requestKey: { customerId, requestKey: body.key } } });
      return this.get(customerId, existing.id);
    }
    await this.reply(row, turns);
    return this.get(customerId, row.id);
  }

  async send(customerId: number, id: number, body: Message) {
    const row = await this.own(customerId, id);
    const turns = conversation(row);
    if (turns.some((turn) => turn.key === body.key)) return this.get(customerId, id);
    if (row.status === 'resolved') throw new ConflictException('This conversation is closed for new messages');
    if (turns.length >= 50) throw new BadRequestException('This conversation has reached its message limit');
    const next: Turn[] = [...turns, { role: 'user', content: body.text.trim(), key: body.key }];
    const saved = await this.db.supportTicket.updateMany({ where: { id, revision: row.revision, status: row.status }, data: { messages: next, revision: { increment: 1 } } });
    if (!saved.count) throw new ConflictException('This ticket changed. Open it again before sending');
    if (row.status === 'open') await this.reply({ ...row, revision: row.revision + 1 }, next);
    return this.get(customerId, id);
  }

  private async reply(row: SupportTicket, turns: Turn[]) {
    const decision = await triage(turns, row.category as Category);
    const messages: Turn[] = [...turns, { role: 'assistant', content: decision.visit
      ? 'This looks like it may need an on-site visit. WANCOM will check for an available technician.' : decision.reply }];
    const saved = await this.db.supportTicket.updateMany({
      where: { id: row.id, revision: row.revision, status: 'open' },
      data: { category: decision.category, messages, status: decision.visit ? 'visit_requested' : 'open', revision: { increment: 1 } },
    });
    if (saved.count && decision.visit) await this.field('assign', { ticketId: row.id });
  }

  async visit(customerId: number, id: number) {
    const row = await this.own(customerId, id);
    if (row.category !== 'network' || row.status === 'resolved') throw new BadRequestException('Visits are available for open network tickets');
    await this.db.supportTicket.updateMany({ where: { id, status: 'open' }, data: { status: 'visit_requested', revision: { increment: 1 } } });
    await this.field('assign', { ticketId: id });
    return this.get(customerId, id);
  }

  async resolve(customerId: number, id: number, rating?: number) {
    const row = await this.own(customerId, id);
    if (row.status === 'resolved') return this.get(customerId, id);
    if (row.status === 'visit_requested') {
      const jobs = await this.field('status', { ids: [id] });
      if (jobs?.[0]?.status !== 'completed') throw new ConflictException('This visit is still open');
    }
    const saved = await this.db.supportTicket.updateMany({ where: { id, revision: row.revision }, data: { status: 'resolved', rating, revision: { increment: 1 } } });
    if (!saved.count) throw new ConflictException('This ticket changed. Refresh and try again');
    if (rating && row.status === 'visit_requested') await this.field('rating', { ticketId: id, rating });
    return this.get(customerId, id);
  }

  async reopen(customerId: number, id: number, reason: string) {
    const row = await this.own(customerId, id);
    if (row.category !== 'network') throw new BadRequestException('Only network visits can be reopened');
    const jobs = await this.field('status', { ids: [id] });
    if (!jobs?.[0] || !['completed', 'queued'].includes(jobs[0].status)) throw new ConflictException('Only completed visits can be reopened');
    const messages: Turn[] = [...conversation(row), { role: 'user', content: 'Issue still unresolved: ' + reason }];
    const saved = await this.db.supportTicket.updateMany({ where: { id, revision: row.revision }, data: { status: 'visit_requested', rating: null, messages, revision: { increment: 1 } } });
    if (!saved.count) throw new ConflictException('This ticket changed. Refresh and try again');
    const changed = await this.field('reopen', { ticketId: id, reason });
    if (changed === null) throw new ConflictException('Your unresolved report was saved, but dispatch is unavailable. Try reopening the visit again.');
    return this.get(customerId, id);
  }

  async queue(branchIds?: number[]) {
    const rows = await this.db.supportTicket.findMany({
      where: branchIds ? { customer: { branchId: { in: branchIds } } } : {},
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 100, include: { customer: { select: { fullName: true, city: true, areaId: true } } } });
    return rows.map((row) => ({ ...this.show(row), status: row.status, customer: row.customer, customerId: row.customerId }));
  }

  async dispatchQueue() {
    return this.db.supportTicket.findMany({ where: { status: 'visit_requested', category: 'network' }, select: { id: true, status: true, category: true }, orderBy: { createdAt: 'asc' } });
  }

  async fieldTicket(id: number) {
    const row = await this.db.supportTicket.findUnique({ where: { id }, include: { customer: { select: { fullName: true, city: true, areaId: true, address: true, phone: true } } } });
    if (!row) throw new NotFoundException('Ticket not found');
    return { id, number: reference(id), subject: row.subject, category: row.category, status: row.status, customerId: row.customerId,
      customer: row.customer, messages: visibleTurns(row) };
  }

  async staffReply(id: number, text: string) {
    const row = await this.db.supportTicket.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Ticket not found');
    if (row.status === 'resolved') throw new ConflictException('This ticket has been resolved');
    const messages: Turn[] = [...conversation(row), { role: 'assistant', content: text.trim(), staff: true }];
    const saved = await this.db.supportTicket.updateMany({ where: { id, revision: row.revision }, data: { messages, revision: { increment: 1 } } });
    if (!saved.count) throw new ConflictException('This ticket changed. Refresh and try again');
    return this.fieldTicket(id);
  }
}
