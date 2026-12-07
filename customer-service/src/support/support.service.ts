import { intakeCategory, reportsNetworkComplaint } from './triage-policy';
import { ticketStatusQuestion } from './support-question-bank';
import type { SupportAdvance, SupportInvoice, SupportPayment } from '../billing/support-billing';
import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma, SupportTicket } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AccountContext, Category, Decision, fallback, replyLanguage, supportScopeNotice, Turn, triage } from './triage';
import { verifiedPaymentHold, paymentHoldMessage } from './billing-access';
import { billingFlow, verifiedBillingReply } from './billing-review';
import { BillingClient } from '../billing/billing.client';

import { packageDiscount, planPrice, subscriberPackagePrice } from '../packages/package-pricing';
import { offeredPackage } from '../packages/package-availability';
import { confirmedFieldFault, networkState } from './conversation-state';

type Message = { text: string; key: string };
type Job = { supportTicketId: number; jobNumber: string; status: string; queueReason?: string; scheduledAt?: string; technician?: { name: string; employeeCode: string } };
const assignedStates = new Set(['scheduled', 'in_progress', 'blocked', 'awaiting_approval']);
const assignedReply = 'Your ticket is already assigned. Our staff will contact you shortly.';
function packageCatalogQuestion(text: string): boolean {
  const asksForChange = /\b(?:change|switch|upgrade|downgrade|renew|badal\w*)\b/i;
  if (asksForChange.test(text) || billingFlow(text)) return false;
  const current = /\b(?:current|existing|active|mera|meri|meray|mere|my|abhi|filhal)\b.{0,24}\b(?:package|pakej|plan)\b/i;
  const catalog = /\b(?:available|offered|which|what|list|show|price|prices|cost|qeemat)\b.{0,30}\b(?:packages?|pakej|plans?)\b|\b(?:packages?|pakej|plans?)\b.{0,24}\b(?:available|options|prices?|cost|qeemat|kaun\s*se?|kon\s*se?|kons[ae]|current|active)\b|^\s*(?:packages?|pakej|plans?)[.!?\s]*$/i;
  return current.test(text) || catalog.test(text);
}

const packagePriceFormat = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 });
const reference = (id: number) => 'WC-' + String(id).padStart(6, '0');
const conversation = (row: SupportTicket) => row.messages as Turn[];
const visibleTurns = (row: SupportTicket, includeInvoice = false) => conversation(row).map(
  ({ role, content, staff, source, visitRecommended, invoice, billingAction }) => ({
    role, content: role === 'assistant' && !staff && /^AI (assistant|response)\b/i.test(content) ? 'Please describe your WANCOM internet or billing issue.' : content, staff, source, visitRecommended, ...(includeInvoice && invoice ? { invoice } : {}), ...(includeInvoice && billingAction ? { billingAction } : {}),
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
    const lastAssistant = [...conversation(row)].reverse().find((t) => t.role === 'assistant' && !t.staff && t.reason !== 'outside_support_scope');
    return {
      paymentRequired: lastAssistant?.reason === 'billing_payment_required',
      aiStatus: ['billing_payment_required', 'visit_request_recorded', 'verified_billing_guidance', 'verified_package_details', 'guided_troubleshooting', 'existing_visit_status', 'existing_ticket_status', 'verified_network_explanation'].includes(lastAssistant?.reason || '') ? 'unknown' : lastAssistant?.source === 'notice' ? (/endpoint|provider|model_unavailable/.test(lastAssistant.reason || '') ? 'unavailable' : 'unverified') : lastAssistant?.source === 'model' ? 'available' : 'unknown',
      visitRecommended: lastAssistant?.visitRecommended === true,
      id: row.id, number: reference(row.id), subject: row.subject, category: row.category,
      state: row.status === 'visit_requested' ? currentJob?.status || 'awaiting_assignment' : row.status,
      fieldUnavailable, jobNumber: currentJob?.jobNumber, rating: row.rating, createdAt: row.createdAt, updatedAt: row.updatedAt,
      queueReason: currentJob?.queueReason, technician: currentJob?.status === 'queued' ? undefined : currentJob?.technician, scheduledAt: currentJob?.scheduledAt,
    };
  }

  async list(customerId: number) {
    const orderBy = [{ updatedAt: 'desc' }, { id: 'desc' }] as const;
    const [rows, active] = await Promise.all([
      this.db.supportTicket.findMany({ where: { customerId }, orderBy: [...orderBy], take: 40 }),
      this.db.supportTicket.findFirst({ where: { customerId, status: { not: 'resolved' } }, orderBy: [...orderBy] }),
    ]);
    if (active && !rows.some((row) => row.id === active.id)) rows.unshift(active);
    const ids = rows.filter((row) => row.status === 'visit_requested').map((row) => row.id);
    const jobs = ids.length ? await this.field('status', { ids }) : [];
    return rows.map((row) => this.show(row, jobs?.find((job) => job.supportTicketId === row.id), jobs === null && ids.includes(row.id)));
  }

  async get(customerId: number, id: number) {
    const row = await this.own(customerId, id);
    const jobs = row.status === 'visit_requested' ? await this.field('status', { ids: [id] }) : [];
    const ticket = this.show(row, jobs?.[0], jobs === null);
    const messages = visibleTurns(row, true);
    if (assignedStates.has(ticket.state)) {
      const dispatchNotice = conversation(row).findLastIndex((turn) =>
        turn.role === 'assistant' && !turn.staff && turn.reason === 'visit_request_recorded');
      const confirmation = { role: 'assistant' as const, content: assignedReply, source: 'notice' as const,
        staff: false, visitRecommended: false, invoice: undefined, billingAction: undefined };
      return { ...ticket, messages: dispatchNotice < 0 ? [confirmation] : [messages[dispatchNotice], confirmation] };
    }
    return { ...ticket, messages };
  }

  private async assertNoOtherOpenTicket(tx: Prisma.TransactionClient, customerId: number, exceptId?: number) {
    const open = await tx.supportTicket.findFirst({
      where: { customerId, status: { not: 'resolved' }, ...(exceptId === undefined ? {} : { id: { not: exceptId } }) },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], select: { id: true },
    });
    if (open) throw new ConflictException({
      message: `Ticket ${reference(open.id)} is still open. Resolve it before starting another ticket.`,
      activeTicketId: open.id,
    });
  }

  private async withCustomerTicketLock<T>(customerId: number, work: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customerId} FOR UPDATE`;
      return work(tx);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  async create(customerId: number, body: Message) {
    const text = body.text.trim();
    const turns: Turn[] = [{ role: 'user', content: text, key: body.key }];
    const { row, created } = await this.withCustomerTicketLock(customerId, async (tx) => {
      const existing = await tx.supportTicket.findUnique({ where: { customerId_requestKey: { customerId, requestKey: body.key } } });
      if (existing) return { row: existing, created: false };
      await this.assertNoOtherOpenTicket(tx, customerId);
      const scope = supportScopeNotice(turns);
      if (scope) throw new BadRequestException(scope.reply);
      const recent = await tx.supportTicket.count({ where: { customerId, createdAt: { gte: new Date(Date.now() - 3600000) } } });
      if (recent >= 12) throw new HttpException('Too many new tickets. Continue an existing conversation or try again later.', 429);
      const row = await tx.supportTicket.create({
        data: { customerId, requestKey: body.key, subject: text.replace(/\s+/g, ' ').slice(0, 140), category: fallback(turns).category, messages: turns },
      });
      return { row, created: true };
    });
    if (created) await this.reply(row, turns);
    return this.get(customerId, row.id);
  }

  async send(customerId: number, id: number, body: Message) {
    const row = await this.own(customerId, id);
    const turns = conversation(row);
    if (turns.some((turn) => turn.key === body.key)) return this.get(customerId, id);
    if (row.status === 'resolved') throw new ConflictException('This conversation is closed for new messages');
    if (row.status === 'visit_requested') {
      const ticket = await this.get(customerId, id);
      if (assignedStates.has(ticket.state)) return ticket;
    }
    if (turns.length >= 50) throw new BadRequestException('This conversation has reached its message limit');
    const next: Turn[] = [...turns, { role: 'user', content: body.text.trim(), key: body.key }];
    const scope = supportScopeNotice(next, row.category as Category);
    const messages: Turn[] = scope
      ? [...next, { role: 'assistant', content: scope.reply, source: scope.source, reason: scope.reason }]
      : next;
    const saved = await this.db.supportTicket.updateMany({ where: { id, revision: row.revision, status: row.status }, data: { messages, revision: { increment: 1 } } });
    if (!saved.count) throw new ConflictException('This ticket changed. Open it again before sending');
    if (!scope && ['open', 'visit_requested'].includes(row.status)) await this.reply({ ...row, revision: row.revision + 1 }, next);
    return this.get(customerId, id);
  }

  private async billingContext(customerId: number, includeInvoice = false, includeLastPayment = false, includeAdvance = false) {
    const account: AccountContext = {};
    let paymentRequired = false;
    let invoice: SupportInvoice | null = null;
    let lastPayment: SupportPayment | null = null;
    let advance: SupportAdvance | undefined;
    if (!this.billing) return { account, paymentRequired, invoice, lastPayment, advance };
    try {
      const summary = includeAdvance
        ? await this.billing.getSupportBilling(customerId, false, false, true)
        : await this.billing.getSupportBilling(customerId, includeInvoice, includeLastPayment);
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
      advance = summary.advance;
      if (invoice) {
        const { invoiceNumber: _reference, items, ...facts } = invoice;
        account.invoice = { ...facts, items: items.map(({ kind, amountPkr }) => ({ kind, amountPkr })) };
      }
    } catch {
      // Fail open for support, but never assert that the customer owes money.
      account.billing = { status: 'unavailable' };
    }
    return { account, paymentRequired, invoice, lastPayment, advance };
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
    // Check the authenticated account for in-scope turns, including short follow-ups.
    const latest = turns.findLast((turn) => turn.role === 'user')?.content || '';
    if (packageCatalogQuestion(latest)) {
      const [customer, packages] = await Promise.all([
        this.db.customer.findUnique({
          where: { id: row.customerId }, select: {
            package: { include: { discounts: { where: { isActive: true } } } },
            activeDiscount: true,
            connectionRequest: { select: { activatedAt: true, monthlyPricePkr: true, quotedOffer: true } },
          },
        }),
        this.db.package.findMany({
          where: offeredPackage, include: { discounts: { where: { isActive: true } } }, orderBy: [{ pricePkr: 'asc' }, { name: 'asc' }],
        }),
      ]);
      const ru = replyLanguage(turns) === 'Roman Urdu';
      const monthly = (amount: number) => `PKR ${packagePriceFormat.format(amount)} ${ru ? 'mahina' : 'per month'}`;
      let current = ru ? 'Aap ke account par filhal koi internet package assign nahi hai.'
        : 'Your account currently has no internet package assigned.';
      if (customer?.package) {
        const { price, offer } = subscriberPackagePrice(customer.package, customer.activeDiscount, customer.connectionRequest);
        const amount = monthly(planPrice(price, offer).netPricePkr);
        current = ru ? `Aap ka current internet package ${customer.package.name} hai — ${amount}.`
          : `Your current internet package is ${customer.package.name} — ${amount}.`;
      }
      const otherPackages = packages.filter((pkg) => pkg.id !== customer?.package?.id);
      const available = otherPackages.length
        ? [ru ? 'Doosre available packages' : 'Other available packages', ...otherPackages.map((pkg) => {
          const price = Number(pkg.pricePkr);
          const { netPricePkr, discount } = planPrice(price, packageDiscount(price, pkg.discounts));
          const original = ru ? `Asal price ${monthly(price)}` : `Original price ${monthly(price)}`;
          const savings = discount?.type === 'percentage'
            ? `${packagePriceFormat.format(discount.value)}% discount`
            : discount ? `PKR ${packagePriceFormat.format(discount.amountPkr)} discount`
              : (ru ? 'Koi discount nahi' : 'No discount');
          const final = ru ? `Aakhri price ${monthly(netPricePkr)}` : `Final price ${monthly(netPricePkr)}`;
          return `• ${pkg.name} — ${original} · ${savings} · ${final}`;
        })].join('\n')
        : (ru ? 'Filhal koi doosra package available nahi hai.' : 'There are currently no other packages available.');
      const messages: Turn[] = [...turns, { role: 'assistant', content: current + '\n\n' + available,
        source: 'notice', reason: 'verified_package_details' }];
      await this.db.supportTicket.updateMany({
        where: { id: row.id, revision: row.revision, status: row.status },
        data: { messages, revision: { increment: 1 } },
      });
      return;
    }
    const flow = billingFlow(latest);
    const network = fallback(turns, row.category as Category).category === 'network';
    const asksForInvoice = Boolean(flow) || /\b(?:bill|billing|invoice|charges?|payments?|paid|refund|balance|dues?|rasid|raseed)\b/i.test(latest);
    const { account, paymentRequired, invoice, lastPayment, advance } = await this.billingContext(row.customerId, asksForInvoice || network, flow === 'refund', flow === 'advance');
    const policyReply = flow ? verifiedBillingReply({
      flow,
      romanUrdu: replyLanguage(turns) === 'Roman Urdu',
      invoice,
      lastPayment,
      advance,
      billingVerified: account.billing?.status === 'verified',
      balancePkr: typeof account.billing?.currentlyDuePkr === 'number' ? account.billing.currentlyDuePkr : undefined,
      packageUsed: flow === 'refund' && await this.paidPackageUsed(row.customerId, lastPayment),
      registeredAddons: flow === 'addon' ? await this.registeredAddonNames(row.customerId) : null,
    }) : undefined;
    const existingVisit = row.status === 'visit_requested';
    const complaint = reportsNetworkComplaint(latest);
    const ru = replyLanguage(turns) === 'Roman Urdu';
    const visitStatusReply = ru
      ? 'Aap ki field visit ki request pehle se darj hai. Isi ticket ke upar visit ka status aur technician assign hone par unka naam dekhein.'
      : 'Your field visit request is already on this ticket. Check the status above the conversation for progress and the technician’s name once assigned.';
    const visitStatus = (): Decision => ({ category: 'network', source: 'notice', assisted: false, visit: false,
      reason: 'existing_visit_status', reply: visitStatusReply });
    let decision: Decision;
    if (policyReply) {
      decision = { category: 'billing', reply: policyReply.reply, visit: false, assisted: false, source: 'notice', reason: 'verified_billing_guidance' };
    } else if (paymentRequired && network) {
      decision = { category: 'network', reply: paymentHoldMessage(replyLanguage(turns) === 'Roman Urdu'),
        visit: false, assisted: false, source: 'notice', reason: 'billing_payment_required' };
    } else if (ticketStatusQuestion.test(latest)) {
      const ref = reference(row.id);
      decision = { category: row.category as Category, source: 'notice', assisted: false, visit: false,
        reason: 'existing_ticket_status', reply: existingVisit
          ? (ru ? `Complaint ${ref} pehle se darj hai. Visit ka status isi ticket par dekhein.`
            : `Complaint ${ref} is already registered. Check this ticket for the visit status.`)
          : (ru ? `Aap ki complaint ${ref} darj hai aur abhi open hai.`
            : `Your complaint ${ref} is already registered and is open.`) };
    } else if (existingVisit && /\b(?:technician|visit|eta|update|status|kab|assigned)\b/i.test(latest)) {
      decision = visitStatus();
    } else if (!existingVisit && network && (confirmedFieldFault(turns) || complaint && (intakeCategory(latest) === 'network' || row.category === 'network'))) {
      decision = this.automaticVisit(turns, account, ru);
    } else {
      decision = await triage(turns, row.category as Category, account);
      if (!existingVisit && decision.source === 'model' && decision.category === 'network' &&
        intakeCategory(latest) !== 'billing' && complaint) {
        decision = this.automaticVisit(turns, account, ru);
      }
    }
    if (existingVisit && (decision.visit || decision.visitRecommended)) decision = visitStatus();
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
      where: { id: row.id, revision: row.revision, status: row.status },
      data: { category: existingVisit || (Boolean(flow) && row.category === 'network') ? row.category : decision.category, messages, status: decision.visit ? 'visit_requested' : row.status, revision: { increment: 1 } },
    });
    if (saved.count && decision.visit) await this.field('assign', { ticketId: row.id });
  }

  private automaticVisit(turns: Turn[], account: AccountContext, romanUrdu: boolean): Decision {
    const details: string[] = [];
    if (account.billing?.status === 'verified' && account.invoice?.status === 'paid') {
      details.push(romanUrdu ? 'Maine aap ka bill check kiya hai. Yeh paid hai.' : 'I checked your bill and confirmed it is paid.');
    } else if (account.billing?.status === 'verified' && account.billing.currentlyDuePkr === 0 && account.billing.openInvoiceCount === 0) {
      details.push(romanUrdu ? 'Maine billing check ki hai. Aap ke account par koi raqam baqi nahi hai.'
        : 'I checked your billing account. There is no outstanding balance.');
    }
    if (networkState(turns).deviceScope === 'single' && !confirmedFieldFault(turns)) {
      details.push(romanUrdu ? 'Aap ki report ke mutabiq masla sirf aap ki device par aa raha hai.'
        : 'Based on your report, the issue is affecting only your device.');
    }
    details.push(romanUrdu ? 'Main aap ki network complaint technician ko assign karne ke liye bhej raha hoon.'
      : 'I’m sending your network ticket for technician assignment.');
    return { category: 'network', source: 'notice', assisted: false, visit: true, reason: 'visit_request_recorded',
      reply: details.join(' ') };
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
    const saved = await this.withCustomerTicketLock(customerId, async (tx) => {
      if (row.status === 'resolved') await this.assertNoOtherOpenTicket(tx, customerId, id);
      return tx.supportTicket.updateMany({ where: { id, revision: row.revision }, data: { status: 'visit_requested', rating: null, messages, revision: { increment: 1 } } });
    });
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
