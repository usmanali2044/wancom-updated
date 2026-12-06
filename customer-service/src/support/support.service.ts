import type { SupportInvoice, SupportPayment } from '../billing/support-billing';
import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma, SupportTicket } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AccountContext, Category, Decision, fallback, replyLanguage, Turn, triage } from './triage';
import { verifiedPaymentHold, paymentHoldMessage } from './billing-access';
import { billingFlow, verifiedBillingReply } from './billing-review';
import { BillingClient } from '../billing/billing.client';

type Message = { text: string; key: string };
type Job = { supportTicketId: number; jobNumber: string; status: string; queueReason?: string; scheduledAt?: string; technician?: { name: string; employeeCode: string } };
const reference = (id: number) => 'WC-' + String(id).padStart(6, '0');
const conversation = (row: SupportTicket) => row.messages as Turn[];
const visibleTurns = (row: SupportTicket, includeInvoice = false) => conversation(row).map(
  ({ role, content, staff, source, visitRecommended, invoice, billingAction }) => ({
    role, content, staff, source, visitRecommended, ...(includeInvoice && invoice ? { invoice } : {}), ...(includeInvoice && billingAction ? { billingAction } : {}),
  }),
);

@Injectable()
export class SupportService {
  constructor(private readonly db: PrismaService, @Optional() private readonly billing?: BillingClient) {}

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
    const currentJob = row.status === 'visit_requested' && job?.status !== 'cancelled' ? job : undefined;
    const lastAssistant = [...conversation(row)].reverse().find((t) => t.role === 'assistant' && !t.staff);
    return {
      paymentRequired: lastAssistant?.reason === 'billing_payment_required',
      aiStatus: ['billing_payment_required', 'visit_request_recorded', 'verified_billing_guidance', 'guided_troubleshooting'].includes(lastAssistant?.reason || '') ? 'unknown' : lastAssistant?.source === 'notice' ? (/endpoint|provider|model_unavailable/.test(lastAssistant.reason || '') ? 'unavailable' : 'unverified') : lastAssistant?.source === 'model' ? 'available' : 'unknown',
      visitRecommended: lastAssistant?.visitRecommended === true,
      id: row.id, number: reference(row.id), subject: row.subject, category: row.category,
      state: row.status === 'visit_requested' ? currentJob?.status || 'awaiting_assignment' : row.status,
      fieldUnavailable, jobNumber: currentJob?.jobNumber, rating: row.rating, createdAt: row.createdAt, updatedAt: row.updatedAt,
      queueReason: currentJob?.queueReason, technician: currentJob?.status === 'queued' ? undefined : currentJob?.technician, scheduledAt: currentJob?.scheduledAt,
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
    return { ...this.show(row, jobs?.[0], jobs === null), messages: visibleTurns(row, true) };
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

  private async billingContext(customerId: number, includeInvoice = false, includeLastPayment = false) {
    const account: AccountContext = {};
    let paymentRequired = false;
    let invoice: SupportInvoice | null = null;
    let lastPayment: SupportPayment | null = null;
    if (!this.billing) return { account, paymentRequired, invoice, lastPayment };
    try {
      const summary = await this.billing.getSupportBilling(customerId, includeInvoice, includeLastPayment);
      const due = summary.currentlyDuePkr == null ? NaN : Number(summary.currentlyDuePkr);
      const count = summary.openInvoiceCount == null ? NaN : Number(summary.openInvoiceCount);
      account.billing = { status: 'verified', ...(Number.isFinite(due) ? { currentlyDuePkr: due } : {}), ...(Number.isFinite(count) ? { openInvoiceCount: count } : {}) };
      const customer = await this.db.customer.findUnique({ where: { id: customerId }, select: { status: true } });
      const history = customer && ['suspended', 'expired'].includes(customer.status)
        ? await this.db.customerHistory.findFirst({ where: { customerId, action: 'status_changed' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { detail: true } }) : null;
      paymentRequired = verifiedPaymentHold(customer, history?.detail, summary);
      account.billing.serviceStatus = customer?.status || 'unknown';
      account.billing.paymentHold = paymentRequired ? 'confirmed' : 'not_confirmed';
      invoice = summary.invoice ?? null;
      lastPayment = summary.lastPayment ?? null;
      if (invoice) {
        const { invoiceNumber: _reference, items, ...facts } = invoice;
        account.invoice = { ...facts, items: items.map(({ kind, amountPkr }) => ({ kind, amountPkr })) };
      }
    } catch {
      // Fail open for support, but never assert that the customer owes money.
      account.billing = { status: 'unavailable' };
    }
    return { account, paymentRequired, invoice, lastPayment };
  }

  private async paidPackageUsed(customerId: number, payment: SupportPayment | null): Promise<boolean> {
    const invoice = payment?.invoice;
    if (payment?.status !== 'succeeded' || !invoice?.includesPackage || invoice.status !== 'paid' || !invoice.paidAt) return false;
    const paidAt = new Date(invoice.paidAt);
    // Billing period dates are Karachi calendar dates stored as date-only values.
    const karachiOffsetMs = 5 * 60 * 60 * 1000;
    const dayMs = 24 * 60 * 60 * 1000;
    const start = new Date(Math.max(Date.parse(invoice.periodStart) - karachiOffsetMs, paidAt.getTime()));
    const end = new Date(Date.parse(invoice.periodEnd) + dayMs - karachiOffsetMs);
    if (!(start < end)) return false;
    try {
      const session = await this.db.radiusSession.findFirst({
        where: { customerId, startedAt: { gte: start }, lastUpdateAt: { lt: end },
          OR: [{ inputOctets: { gt: 0n } }, { outputOctets: { gt: 0n } }] },
        select: { id: true },
      });
      if (session) return true;
      // Daily totals can include traffic before settlement on the same day.
      const firstFullDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + 1));
      const usage = await this.db.usageDaily.findFirst({
        where: { customerId, usageDate: { gte: firstFullDay, lte: new Date(end.getTime() - dayMs) },
          OR: [{ downloadMb: { gt: 0 } }, { uploadMb: { gt: 0 } }] },
        select: { id: true },
      });
      return Boolean(usage);
    } catch {
      return false;
    }
  }

  private async registeredAddonNames(customerId: number): Promise<string[] | null> {
    const now = new Date();
    try {
      const rows = await this.db.customerAddon.findMany({
        where: {
          customerId, status: 'active',
          AND: [
            { OR: [{ startedAt: null }, { startedAt: { lte: now } }] },
            { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          ],
        },
        select: { addonType: { select: { name: true } } },
        orderBy: { addonCode: 'asc' },
      });
      return rows.map(({ addonType }) => addonType.name);
    } catch {
      return null;
    }
  }

  private async reply(row: SupportTicket, turns: Turn[]) {
    // Check the authenticated account on every turn, including short follow-ups.
    const latest = turns.findLast((turn) => turn.role === 'user')?.content || '';
    const flow = billingFlow(latest);
    const asksForInvoice = Boolean(flow) || /\b(?:bill|billing|invoice|charges?|payments?|paid|refund|balance|dues?|rasid|raseed)\b/i.test(latest);
    const { account, paymentRequired, invoice, lastPayment } = await this.billingContext(row.customerId, asksForInvoice, flow === 'refund');
    const policyReply = flow ? verifiedBillingReply({
      flow,
      romanUrdu: replyLanguage(turns) === 'Roman Urdu',
      invoice,
      lastPayment,
      billingVerified: account.billing?.status === 'verified',
      balancePkr: typeof account.billing?.currentlyDuePkr === 'number' ? account.billing.currentlyDuePkr : undefined,
      packageUsed: flow === 'refund' && await this.paidPackageUsed(row.customerId, lastPayment),
      registeredAddons: flow === 'addon' ? await this.registeredAddonNames(row.customerId) : null,
    }) : undefined;
    const network = fallback(turns, row.category as Category).category === 'network';
    let decision: Decision;
    if (policyReply) {
      decision = { category: 'billing', reply: policyReply.reply, visit: false, assisted: false, source: 'notice', reason: 'verified_billing_guidance' };
    } else if (paymentRequired && network) {
      decision = { category: 'network', reply: paymentHoldMessage(replyLanguage(turns) === 'Roman Urdu'),
        visit: false, assisted: false, source: 'notice', reason: 'billing_payment_required' };
    } else {
      decision = await triage(turns, row.category as Category, account);
    }
    if (paymentRequired && (decision.visit || decision.visitRecommended || decision.category === 'network')) {
      decision = { category: 'network', reply: paymentHoldMessage(replyLanguage(turns) === 'Roman Urdu'),
        visit: false, assisted: false, source: 'notice', reason: 'billing_payment_required', visitRecommended: false };
    }
    const shownInvoice = invoice && decision.category === 'billing' && (flow === 'statement' || !policyReply?.action) ? invoice : undefined;
    const messages: Turn[] = [...turns, { role: 'assistant', content: decision.reply,
      source: decision.source, reason: decision.reason, model: decision.model, visitRecommended: decision.visitRecommended === true,
      ...(shownInvoice ? { invoice: shownInvoice } : {}),
      ...(policyReply?.action === 'pay_bill' ? { billingAction: 'pay_bill' as const } : {}) }];
    const saved = await this.db.supportTicket.updateMany({
      where: { id: row.id, revision: row.revision, status: 'open' },
      data: { category: decision.category, messages, status: decision.visit ? 'visit_requested' : 'open', revision: { increment: 1 } },
    });
    if (saved.count && decision.visit) await this.field('assign', { ticketId: row.id });
  }

  async visit(customerId: number, id: number, networkIssue = false) {
    const row = await this.own(customerId, id);
    const offlineManualNetwork = networkIssue && row.category === 'general' && [...conversation(row)].reverse().find((t) => t.role === 'assistant' && !t.staff)?.source === 'notice';
    if (row.category !== 'network' && !offlineManualNetwork || row.status === 'resolved') throw new BadRequestException('Visits are available for open network tickets');
    if (row.status === 'open' && (await this.billingContext(customerId)).paymentRequired) throw new BadRequestException(paymentHoldMessage(false));
    await this.db.supportTicket.updateMany({ where: { id, status: 'open' }, data: { category: 'network', status: 'visit_requested', revision: { increment: 1 } } });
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
      customer: row.customer, messages: visibleTurns(row, true) };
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
