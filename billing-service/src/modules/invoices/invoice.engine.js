import { registerInitialInvoice } from '../../integrations/customer-service.client.js';
import { prisma } from '../../db/prisma.js';
import { writeAudit } from '../../lib/audit.js';
import { addDays, currentBillingPeriod, periodForMonth, karachiParts } from '../../lib/dates.js';
import { addMoney, asDecimalString, discountAmount, money, minMoney, subMoney } from '../../lib/money.js';
import { notifyCustomer } from '../../integrations/notification.client.js';
import { syncCustomerProfile, adjustCreditBalance } from '../billing-profiles/billing-profiles.service.js';
import { queueServiceAction } from '../notifications/service-actions.service.js';
import { supportSuspensions } from './support-access.js';

async function nextInvoiceNumber(tx) {
  const year = karachiParts().year;
  const prefix = `WCM-${year}-`;
  const latest = await tx.invoice.findFirst({
    where: { invoiceNumber: { startsWith: prefix } },
    orderBy: { invoiceNumber: 'desc' },
  });
  const seq = latest ? Number(latest.invoiceNumber.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(seq).padStart(6, '0')}`;
}

export function buildInvoiceDraft(snapshot, { chargeInstallation = false, period } = {}) {
  const billingPeriod = period || currentBillingPeriod();
  const packagePrice = money(snapshot.package?.monthlyPricePkr || 0);
  const discountPkr = discountAmount(packagePrice, snapshot.discount);
  const addons = (snapshot.activeAddons || []).map((addon) => ({
    type: 'addon',
    referenceType: 'addon',
    referenceId: addon.code,
    description: `${addon.name} add-on`,
    quantity: 1,
    unitAmount: money(addon.monthlyPricePkr),
    lineTotal: money(addon.monthlyPricePkr),
    metadataJson: { code: addon.code, name: addon.name },
  }));
  const addonTotal = addons.reduce((sum, item) => addMoney(sum, item.lineTotal), 0);
  const installation = chargeInstallation && !snapshot.isExistingSubscriber
    ? money(snapshot.package?.installationFeePkr || 0)
    : 0;

  const items = [];
  if (snapshot.package) {
    items.push({
      type: 'package',
      referenceType: 'package',
      referenceId: String(snapshot.package.id),
      description: snapshot.package.name,
      quantity: 1,
      unitAmount: packagePrice,
      lineTotal: packagePrice,
      metadataJson: { packageId: snapshot.package.id },
    });
  }
  if (discountPkr > 0 && snapshot.discount) {
    items.push({
      type: 'discount',
      referenceType: 'discount',
      referenceId: String(snapshot.discount.id),
      description: snapshot.discount.name,
      quantity: 1,
      unitAmount: -discountPkr,
      lineTotal: -discountPkr,
      metadataJson: { type: snapshot.discount.type, value: snapshot.discount.value },
    });
  }
  items.push(...addons);
  if (installation > 0) {
    items.push({
      type: 'installation',
      referenceType: 'package',
      referenceId: String(snapshot.package?.id || ''),
      description: 'New connection installation fee',
      quantity: 1,
      unitAmount: installation,
      lineTotal: installation,
      metadataJson: { authorized: true },
    });
  }

  const subtotal = addMoney(packagePrice, addonTotal, installation);
  const discountTotal = discountPkr;
  const totalBeforeCredit = money(Math.max(0, subMoney(subtotal, discountTotal)));

  return {
    billingPeriodStart: billingPeriod.start,
    billingPeriodEnd: billingPeriod.end,
    dueAt: billingPeriod.due,
    subtotal,
    discountTotal,
    installationTotal: installation,
    taxTotal: 0,
    totalBeforeCredit,
    items,
    city: snapshot.city || null,
    packageName: snapshot.package?.name || null,
  };
}

export async function generateInvoiceForCustomer(customerId, options = {}) {
  const { profile, snapshot } = await syncCustomerProfile(customerId);
  const onboarding = options.onboarding === true;
  if (onboarding) {
    const issued = await prisma.invoice.findUnique({ where: { onboardingCustomerId: Number(customerId) }, include: { items: true } });
    if (issued) {
      await registerInitialInvoice(customerId, issued.id);
      return { invoice: issued, created: false, skipped: true };
    }
    if (!snapshot.connectionReadyForInvoice) throw Object.assign(new Error('Connection is not ready for its initial invoice'), { status: 409 });
  } else if (snapshot.isExistingSubscriber === false) {
    throw Object.assign(new Error('Issue the initial invoice from the connection request'), { status: 409 });
  }

  const period = options.period || currentBillingPeriod();
  const existing = await prisma.invoice.findUnique({
    where: {
      customerId_billingPeriodStart: {
        customerId: Number(customerId),
        billingPeriodStart: period.start,
      },
    },
    include: { items: true },
  });
  if (existing) {
    return { invoice: existing, created: false, skipped: true };
  }

  const draft = buildInvoiceDraft(snapshot, {
    chargeInstallation: onboarding || options.chargeInstallation === true,
    period,
  });

  if (onboarding && draft.totalBeforeCredit <= 0) throw Object.assign(new Error('The initial invoice must have a positive balance'), { status: 409 });

  if (!onboarding && snapshot.expiresAt) {
    const expiry = new Date(snapshot.expiresAt);
    const nextPeriodStart = addDays(period.end, 1);
    if (options.period && expiry >= nextPeriodStart) return { invoice: null, created: false, skipped: true };
    if (expiry >= period.start) draft.dueAt = expiry;
  }

  let invoice;
  try {
    invoice = await prisma.$transaction(async (tx) => {
      let creditApplied = 0;
      let total = draft.totalBeforeCredit;
      let balanceDue = total;
      let status = balanceDue === 0 ? 'paid' : 'issued';
      let paidAt = balanceDue === 0 ? new Date() : null;
      let paidAmount = 0;

      const availableCredit = onboarding ? 0 : money(profile.creditBalance);
      if (availableCredit > 0 && balanceDue > 0) {
        creditApplied = minMoney(availableCredit, balanceDue);
        balanceDue = subMoney(balanceDue, creditApplied);
        total = draft.totalBeforeCredit;
        paidAmount = creditApplied;
        status = balanceDue === 0 ? 'paid' : creditApplied > 0 ? 'partial' : 'issued';
        paidAt = balanceDue === 0 ? new Date() : null;
      }

      const invoiceNumber = await nextInvoiceNumber(tx);
      const created = await tx.invoice.create({
        data: {
          invoiceNumber,
          onboardingCustomerId: onboarding ? Number(customerId) : null,
          customerId: Number(customerId),
          radiusUsername: snapshot.radiusUsername ?? snapshot.username,
          subscriptionId: snapshot.subscriptionId ? String(snapshot.subscriptionId) : null,
          dealerId: snapshot.dealerId ? Number(snapshot.dealerId) : null,
          branchId: snapshot.branchId ? Number(snapshot.branchId) : null,
          dealerName: snapshot.dealerName || null,
          customerName: snapshot.fullName,
          customerWhatsapp: snapshot.whatsapp || snapshot.phone || null,
          billingMonth: `${draft.billingPeriodStart.getUTCFullYear()}-${String(draft.billingPeriodStart.getUTCMonth() + 1).padStart(2, '0')}`,
          billingPeriodStart: draft.billingPeriodStart,
          billingPeriodEnd: draft.billingPeriodEnd,
          dueAt: onboarding ? addDays(new Date(), 7) : draft.dueAt,
          graceDays: snapshot.billingGraceDays ?? 3,
          subtotal: asDecimalString(draft.subtotal),
          discountTotal: asDecimalString(draft.discountTotal),
          installationTotal: asDecimalString(draft.installationTotal),
          taxTotal: asDecimalString(0),
          creditApplied: asDecimalString(creditApplied),
          total: asDecimalString(total),
          paidAmount: asDecimalString(paidAmount),
          balanceDue: asDecimalString(balanceDue),
          status,
          paidAt,
          city: draft.city,
          packageName: draft.packageName,
          notes: options.notes || null,
          generatedBy: options.generatedBy || 'cron',
          items: {
            create: [
              ...draft.items.map((item) => ({
                type: item.type,
                referenceType: item.referenceType,
                referenceId: item.referenceId,
                description: item.description,
                quantity: asDecimalString(item.quantity),
                unitAmount: asDecimalString(item.unitAmount),
                lineTotal: asDecimalString(item.lineTotal),
                metadataJson: item.metadataJson || undefined,
              })),
              ...(creditApplied > 0 ? [{
                type: 'credit',
                referenceType: 'credit',
                referenceId: String(customerId),
                description: 'Advance credit applied',
                quantity: asDecimalString(1),
                unitAmount: asDecimalString(-creditApplied),
                lineTotal: asDecimalString(-creditApplied),
                metadataJson: { source: 'credit_balance' },
              }] : []),
            ],
          },
        },
        include: { items: true },
      });

      if (creditApplied > 0) {
        await adjustCreditBalance(customerId, -creditApplied, tx);
        await tx.creditLedger.create({
          data: {
            customerId: Number(customerId),
            type: 'credit_applied',
            amount: asDecimalString(-creditApplied),
            invoiceId: created.id,
            reason: 'Applied to invoice on generation',
            createdByType: 'system',
            createdById: 'invoice_engine',
          },
        });
      }

      await notifyCustomer({
        customerId: Number(customerId),
        invoiceId: created.id,
        template: 'invoice_issued',
        email: snapshot.email,
        message: `Invoice ${created.invoiceNumber} issued. Amount due: Rs ${created.balanceDue}.`,
      }, tx);
      return created;
    });
  } catch (error) {
    if (!onboarding || error?.code !== 'P2002') throw error;
    const issued = await prisma.invoice.findUnique({ where: { onboardingCustomerId: Number(customerId) }, include: { items: true } });
    if (!issued) throw error;
    await registerInitialInvoice(customerId, issued.id);
    return { invoice: issued, created: false, skipped: true };
  }
  if (onboarding) await registerInitialInvoice(customerId, invoice.id);

  await writeAudit({
    actorType: 'system',
    action: 'invoice_generated',
    entityType: 'invoice',
    entityId: invoice.id,
    safeMetadataJson: { invoiceNumber: invoice.invoiceNumber, customerId, status: invoice.status },
  });

  if (invoice.status === 'paid') {
    await queueServiceAction({
      customerId: Number(customerId),
      action: 'activate',
      reason: 'Invoice paid by advance credit on generation',
      invoiceId: invoice.id,
    });
  }

  return { invoice, created: true, skipped: false };
}

export async function generateMonthlyInvoices({ cities, year, month, period: configuredPeriod } = {}) {
  const period = configuredPeriod || (year && month ? periodForMonth(year, month) : currentBillingPeriod());
  const profiles = await prisma.billingProfile.findMany({
    where: {
      status: 'active',
      ...(cities?.length ? { city: { in: cities } } : {}),
    },
  });

  const results = { created: 0, skipped: 0, failed: 0, errors: [] };
  for (const profile of profiles) {
    try {
      const result = await generateInvoiceForCustomer(profile.customerId, { period });
      if (result.created) results.created += 1;
      else results.skipped += 1;
    } catch (error) {
      results.failed += 1;
      results.errors.push({ customerId: profile.customerId, message: error.message });
    }
  }
  return { period, ...results };
}

export async function getInvoice(id) {
  return prisma.invoice.findUnique({
    where: { id: Number(id) },
    include: { items: true, payments: { orderBy: { createdAt: 'desc' } } },
  });
}

export async function listInvoices(filters = {}) {
  const page = Math.max(Number(filters.page) || 1, 1);
  const pageSize = Math.min(Math.max(Number(filters.pageSize) || 20, 1), 100);
  const where = {};
  if (filters.customerId) where.customerId = Number(filters.customerId);
  if (filters.dealerId) where.dealerId = Number(filters.dealerId);
  if (filters.dealerIds?.length) where.dealerId = { in: filters.dealerIds.map(Number) };
  if (filters.branchIds?.length) where.branchId = { in: filters.branchIds.map(Number) };
  if (filters.billingMonth) where.billingMonth = filters.billingMonth;
  if (filters.status) where.status = filters.status;
  if (filters.city) where.city = filters.city;
  if (filters.cities?.length) where.city = { in: filters.cities };
  if (filters.packageName) where.packageName = filters.packageName;
  if (filters.from || filters.to) {
    where.issuedAt = {};
    if (filters.from) where.issuedAt.gte = new Date(filters.from);
    if (filters.to) where.issuedAt.lte = new Date(filters.to);
  }
  if (filters.search) {
    where.OR = [
      { invoiceNumber: { contains: filters.search } },
      { packageName: { contains: filters.search } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.invoice.findMany({
      where,
      include: { items: true },
      orderBy: { issuedAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.invoice.count({ where }),
  ]);
  return { items, total, page, pageSize, pages: Math.ceil(total / pageSize) };
}

export async function customerBillingSummary(customerId) {
  const profile = await prisma.billingProfile.findUnique({ where: { customerId: Number(customerId) } });
  const open = await prisma.invoice.findMany({
    where: {
      customerId: Number(customerId),
      status: { in: ['issued', 'partial', 'overdue'] },
    },
    include: { items: true },
    orderBy: { dueAt: 'asc' },
  });
  const latestPaid = await prisma.invoice.findFirst({
    where: { customerId: Number(customerId), status: 'paid' },
    orderBy: { paidAt: 'desc' },
  });
  const currentlyDuePkr = open.reduce((sum, inv) => addMoney(sum, inv.balanceDue), 0);
  const nextOpen = open[0] || null;
  return {
    customerId: Number(customerId),
    creditBalance: money(profile?.creditBalance || 0),
    currentlyDuePkr,
    openInvoiceCount: open.length,
    supportSuspensions: supportSuspensions(open),
    nextDueAt: nextOpen?.dueAt || null,
    nextInvoice: nextOpen,
    latestPaidInvoice: latestPaid,
    city: profile?.city || null,
    email: profile?.email || null,
    phone: profile?.phone || null,
    customerName: profile?.customerName || null,
    customerUsername: profile?.customerUsername || null,
    dealerId: profile?.dealerId || null,
    branchId: profile?.branchId || null,
    dealerName: profile?.dealerName || null,
  };
}

export async function allocatePaymentToInvoice(invoiceId, amount, tx = prisma) {
  const invoice = await tx.invoice.findUnique({ where: { id: Number(invoiceId) } });
  if (!invoice) throw Object.assign(new Error('Invoice not found'), { status: 404 });
  if (['void', 'paid'].includes(invoice.status)) {
    throw Object.assign(new Error('Invoice cannot accept payment'), { status: 400 });
  }

  const pay = minMoney(amount, invoice.balanceDue);
  const paidAmount = addMoney(invoice.paidAmount, pay);
  const balanceDue = subMoney(invoice.balanceDue, pay);
  const status = balanceDue === 0 ? 'paid' : 'partial';
  const updated = await tx.invoice.update({
    where: { id: invoice.id },
    data: {
      paidAmount: asDecimalString(paidAmount),
      balanceDue: asDecimalString(balanceDue),
      status,
      paidAt: status === 'paid' ? new Date() : invoice.paidAt,
    },
  });
  return { invoice: updated, applied: pay, fullyPaid: status === 'paid' };
}

export async function markOverdueInvoices() {
  const now = new Date();
  const due = await prisma.invoice.findMany({
    where: {
      status: { in: ['issued', 'partial'] },
      dueAt: { lt: now },
      balanceDue: { gt: 0 },
    },
  });
  let updated = 0;
  for (const invoice of due) {
    const marked = await prisma.$transaction(async (tx) => {
      const result = await tx.invoice.updateMany({
        where: { id: invoice.id, status: { in: ['issued', 'partial'] }, dueAt: { lt: now }, balanceDue: { gt: 0 } },
        data: { status: 'overdue' },
      });
      if (!result.count) return false;
      const [current, profile] = await Promise.all([
        tx.invoice.findUniqueOrThrow({ where: { id: invoice.id } }),
        tx.billingProfile.findUnique({ where: { customerId: invoice.customerId } }),
      ]);
      await notifyCustomer({
        customerId: invoice.customerId,
        invoiceId: invoice.id,
        template: 'overdue',
        email: profile?.email,
        message: `Invoice ${invoice.invoiceNumber} is overdue. Balance due: Rs ${current.balanceDue}.`,
      }, tx);
      return true;
    });
    if (marked) updated += 1;
  }
  return { updated };
}
