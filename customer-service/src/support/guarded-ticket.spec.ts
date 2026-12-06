import { SupportService } from './support.service';
import { fallback, triage } from './triage';
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('../billing/billing.client', () => ({ BillingClient: class {} }));
jest.mock('./triage', () => ({ ...jest.requireActual('./triage'), triage: jest.fn() }));

describe('Support persistence, provenance and manual operations', () => {
  function fixture() {
    let row: any;
    const supportTicket = {
      findUnique: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0),
      create: jest.fn(async ({ data }) => (row = { id: 9, revision: 0, status: 'open', ...data })),
      findFirst: jest.fn(async () => row),
      updateMany: jest.fn(async ({ data }) => { row = { ...row, ...data, revision: row.revision + 1 }; return { count: 1 }; }),
    };
    const billing = { getSupportBilling: jest.fn().mockResolvedValue({ currentlyDuePkr: 1500, openInvoiceCount: 1, customerId: 3, username: 'must-not-be-sent', nextInvoice: { privateData: 'never send' } }) };
    const db = {
      supportTicket,
      customer: { findUnique: jest.fn().mockResolvedValue({ status: 'active' }) },
      customerAddon: { findMany: jest.fn().mockResolvedValue([]) },
      radiusSession: { findFirst: jest.fn().mockResolvedValue(null) },
      usageDaily: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new SupportService(db as any, billing as any);
    const field = jest.spyOn(service as any, 'field').mockResolvedValue([]);
    return { service, supportTicket, field, billing, db };
  }
  beforeEach(() => jest.clearAllMocks());
  it('stores actual model text and source, with a recommendation but no unconfirmed dispatch', async () => {
    (triage as jest.Mock).mockResolvedValue({ category: 'network', reply: 'The red LOS may need a visit. Would you like one?', source: 'model', model: 'fixture-model', reason: 'validated', visit: false, visitRecommended: true });
    const { service, field, supportTicket } = fixture();
    const result = await service.create(3, { text: 'The fibre is broken', key: 'fixture-network' });
    expect(result.aiStatus).toBe('available'); expect(result.state).toBe('open'); expect(result.visitRecommended).toBe(true);
    expect(result.messages.at(-1)).toMatchObject({ source: 'model', content: 'The red LOS may need a visit. Would you like one?' });
    expect(supportTicket.updateMany.mock.calls[0][0].data.messages.at(-1)).toMatchObject({ model: 'fixture-model', reason: 'validated' });
    expect(field).not.toHaveBeenCalled();
  });
  it('persists an explicit offline notice; no troubleshooting or dispatch is invented', async () => {
    (triage as jest.Mock).mockImplementation((turns) => fallback(turns));
    const { service, field } = fixture();
    const result = await service.create(3, { text: 'Help me please', key: 'fixture-offline' });
    expect(result.aiStatus).toBe('unavailable'); expect(result.messages.at(-1)?.source).toBe('notice'); expect(field).not.toHaveBeenCalled();
    await expect(service.visit(3, result.id)).rejects.toMatchObject({ status: 400 });
    await service.visit(3, result.id, true);
    expect(field).toHaveBeenCalledWith('assign', { ticketId: result.id });
  });
  it('passes only whitelisted customer-owned billing aggregates to inference', async () => {
    (triage as jest.Mock).mockResolvedValue({ category: 'billing', reply: 'Staff can review the disputed charge.', source: 'model', visit: false });
    const { service, billing } = fixture();
    await service.create(3, { text: 'Please explain my service charge', key: 'fixture-billing' });
    expect(billing.getSupportBilling).toHaveBeenCalledWith(3, true, false);
    expect((triage as jest.Mock).mock.calls[0][2]).toEqual({ billing: { status: 'verified', currentlyDuePkr: 1500, openInvoiceCount: 1, serviceStatus: 'active', paymentHold: 'not_confirmed' } });
  });  it('distinguishes rejected output from provider downtime in the API', async () => {
    (triage as jest.Mock).mockResolvedValue({ category: 'network', reply: 'AI response could not be verified.', source: 'notice', reason: 'unsupported_action_claim', visit: false });
    const { service } = fixture();
    expect((await service.create(3, { text: 'Internet issue', key: 'fixture-unverified' })).aiStatus).toBe('unverified');
  });

  it('shows queued status on consent and only displays an assignment after dispatch reports it', async () => {
    const actualTriage = jest.requireActual<typeof import('./triage')>('./triage').triage;
    const { service, field } = fixture();
    (triage as jest.Mock).mockResolvedValueOnce({
      category: 'network', reply: 'Would you like a technician visit?', source: 'model',
      visitRecommended: true, visit: false,
    }).mockImplementationOnce(actualTriage);
    const ticket = await service.create(3, { text: 'The fibre cable is broken', key: 'offer' });
    field.mockResolvedValueOnce([]).mockResolvedValueOnce([{ supportTicketId: ticket.id, jobNumber: 'JOB-9', status: 'queued' }]);
    const queued = await service.send(3, ticket.id, { text: 'Yes please', key: 'consent' });
    expect(queued).toMatchObject({ state: 'queued', aiStatus: 'unknown' });
    expect(queued.technician).toBeUndefined();
    expect(queued.messages.at(-1)).toMatchObject({ source: 'notice', content: expect.stringContaining('request has been recorded') });
    expect(field).toHaveBeenCalledWith('assign', { ticketId: ticket.id });
    const technician = { name: 'Test technician', employeeCode: 'TECH-9' };
    field.mockResolvedValueOnce([{ supportTicketId: ticket.id, jobNumber: 'JOB-9', status: 'scheduled', technician }]);
    expect(await service.get(3, ticket.id)).toMatchObject({ state: 'scheduled', technician });
    field.mockResolvedValueOnce([{ supportTicketId: ticket.id, jobNumber: 'JOB-9', status: 'cancelled', technician }]);
    expect(await service.get(3, ticket.id)).toMatchObject({ state: 'awaiting_assignment', technician: undefined });
  });

  it('shows a verified MCP invoice to its customer without passing invoice references or raw labels to the model', async () => {
    const { service, billing } = fixture();
    const invoice = {
      invoiceNumber: 'WCM-TEST', billingMonth: '2026-12', status: 'partial', dueAt: '2026-12-15T00:00:00Z',
      totalPkr: 2800, paidPkr: 2000, balancePkr: 800, moreItems: false,
      items: [{ kind: 'addon', label: 'Static IP', amountPkr: 300 }],
      recentPayments: [{ amountPkr: 2000, receivedAt: null }],
    };
    billing.getSupportBilling.mockResolvedValue({ currentlyDuePkr: 800, openInvoiceCount: 1, invoice });
    const ticket = await service.create(3, { text: 'There is an extra charge on my bill', key: 'invoice-detail' });
    expect(billing.getSupportBilling).toHaveBeenCalledWith(3, true, false);
    expect(triage).not.toHaveBeenCalled();
    expect(ticket.messages.at(-1)).toMatchObject({ source: 'notice', invoice });
    expect(ticket.messages.at(-1)?.content).toContain('partially paid');
    expect(ticket.messages.at(-1)?.content).toContain('Static IP');
    expect(ticket.messages.at(-1)?.content).toContain('2,000');
  });

  it('states that a verified bill is paid and shows its lines in the chat', async () => {
    const { service, billing } = fixture();
    const invoice = {
      invoiceNumber: 'WCM-PAID', billingMonth: '2026-12', status: 'paid', dueAt: '2026-12-12T00:00:00.000Z',
      totalPkr: 3300, paidPkr: 3300, balancePkr: 0, moreItems: false,
      items: [{ kind: 'package', label: '10Mbps-Monthly', amountPkr: 1500 }, { kind: 'installation', label: 'New connection installation fee', amountPkr: 1800 }],
      recentPayments: [{ amountPkr: 3300, receivedAt: '2026-12-05T10:05:21.209Z' }],
    };
    billing.getSupportBilling.mockResolvedValue({ currentlyDuePkr: 0, openInvoiceCount: 0, invoice });
    const ticket = await service.create(3, { text: 'Acha Mera bill paid hai?', key: 'paid-status' });
    const message = ticket.messages.at(-1);
    expect(triage).not.toHaveBeenCalled();
    expect(message?.invoice).toEqual(invoice);
    expect(message?.billingAction).toBeUndefined();
    expect(message?.content).toContain('paid hai');
    expect(message?.content).toContain('10Mbps-Monthly');
    expect(message?.content).toContain('3,300');
    expect(message?.content).not.toMatch(/transfer|confirm nahi/i);
  });

  const lastPayment = {
    status: 'succeeded', amountPkr: 2400, receivedAt: '2026-12-05T09:00:00.000Z',
    invoice: {
      invoiceNumber: 'WCM-SUPPORT-TEST', status: 'paid', includesPackage: true,
      paidAt: '2026-12-05T09:00:00.000Z', periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2026-12-31T00:00:00.000Z',
    },
  };

  it.each([true, false])('only applies the used-package rule when there is usage evidence (%s)', async (hasUsage) => {
    const { service, billing, db, field } = fixture();
    billing.getSupportBilling.mockResolvedValue({ currentlyDuePkr: 0, openInvoiceCount: 0, lastPayment });
    db.radiusSession.findFirst.mockResolvedValue(hasUsage ? { id: 2 } : null);
    const ticket = await service.create(3, { text: 'Meri last payment refund karo', key: 'refund-used' });
    const message = ticket.messages.at(-1);
    expect(billing.getSupportBilling).toHaveBeenCalledWith(3, true, true);
    expect(message?.content).toContain('payment process ho chuki hai');
    expect(message?.content.includes('refundable nahi hai')).toBe(hasUsage);
    expect(message?.content).toContain('support@wancom.online');
    expect(db.radiusSession.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ customerId: 3, startedAt: { gte: new Date(lastPayment.invoice.paidAt) } }),
    }));
    expect(triage).not.toHaveBeenCalled();
    expect(field).not.toHaveBeenCalled();
  });

  it('offers Pay Bill for an unpaid invoice only when no processed payment was found', async () => {
    const { service, billing } = fixture();
    billing.getSupportBilling.mockResolvedValue({ currentlyDuePkr: 1800, openInvoiceCount: 1, lastPayment: null, invoice: { paidPkr: 0, balancePkr: 1800, items: [] } });
    const ticket = await service.create(3, { text: 'Please refund my last payment', key: 'refund-unpaid' });
    const message = ticket.messages.at(-1);
    expect(message).toMatchObject({ source: 'notice', billingAction: 'pay_bill' });
    expect(message?.invoice).toBeUndefined();
    expect(message?.content).not.toContain('payment was processed');
  });

  it('does not claim an already-refunded payment was ineligible or offer payment for a different bill', async () => {
    const { service, billing, db } = fixture();
    billing.getSupportBilling.mockResolvedValue({ currentlyDuePkr: 1800, openInvoiceCount: 1, lastPayment: { ...lastPayment, status: 'refunded' } });
    const ticket = await service.create(3, { text: 'Refund my last payment', key: 'already-refunded' });
    expect(ticket.messages.at(-1)?.content).toContain('recorded as refunded');
    expect(ticket.messages.at(-1)?.billingAction).toBeUndefined();
    expect(db.radiusSession.findFirst).not.toHaveBeenCalled();
  });

  it.each([['Static IP'], []])('shows the current add-on record and gives a support route for disputes (%p)', async (...names) => {
    const { service, db } = fixture();
    db.customerAddon.findMany.mockResolvedValue(names.map(name => ({ addonType: { name } })));
    const ticket = await service.create(3, { text: 'Mene add on nahi liya', key: 'addon-dispute' });
    const message = ticket.messages.at(-1);
    expect(message?.content).toContain(names.length ? 'Static IP' : 'koi active add-on record nahi mila');
    expect(message?.content).toContain('support@wancom.online');
    expect(message?.billingAction).toBeUndefined();
    expect(db.customerAddon.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ customerId: 3, status: 'active' }) }));
    expect(triage).not.toHaveBeenCalled();
  });

});
