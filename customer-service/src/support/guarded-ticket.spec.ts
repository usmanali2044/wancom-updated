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
      package: { findMany: jest.fn().mockResolvedValue([]) },
      customerAddon: { findMany: jest.fn().mockResolvedValue([]) },
      radiusSession: { findFirst: jest.fn().mockResolvedValue(null) },
      usageDaily: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    Object.assign(db, {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 3 }]),
      $transaction: async (work: (tx: typeof db) => unknown) => work(db),
    });
    const service = new SupportService(db as any, billing as any);
    const field = jest.spyOn(service as any, 'field').mockResolvedValue([]);
    return { service, supportTicket, field, billing, db };
  }
  beforeEach(() => jest.clearAllMocks());
  it('returns the existing ticket on a retry and blocks a different request while it is unresolved', async () => {
    const { service, supportTicket } = fixture();
    (triage as jest.Mock).mockResolvedValue({ category: 'network', reply: 'Does Wi-Fi work on another device?', visit: false });
    const input = { text: 'My internet is down', key: 'ticket-one' };
    const first = await service.create(3, input);
    supportTicket.findUnique.mockResolvedValueOnce({ id: first.id });
    expect((await service.create(3, input)).id).toBe(first.id);
    await expect(service.create(3, { text: 'Please check my bill', key: 'ticket-two' }))
      .rejects.toMatchObject({ status: 409, response: { activeTicketId: first.id } });
    expect(supportTicket.create).toHaveBeenCalledTimes(1);
  });

  it('declines an off-topic first message without opening a ticket or accessing billing', async () => {
    const { service, supportTicket, billing } = fixture();
    await expect(service.create(3, { text: 'Which film won the award?', key: 'off-topic' })).rejects.toMatchObject({ status: 400 });
    expect(supportTicket.create).not.toHaveBeenCalled();
    expect(billing.getSupportBilling).not.toHaveBeenCalled();
    expect(triage).not.toHaveBeenCalled();
  });

  it('declines an unrelated follow-up without checking billing or changing the active category', async () => {
    const { service, billing } = fixture();
    (triage as jest.Mock).mockResolvedValue({ category: 'network', reply: 'Does Wi-Fi work on another device?', visit: false });
    const first = await service.create(3, { text: 'My internet is down', key: 'first-topic' });
    billing.getSupportBilling.mockClear();
    (triage as jest.Mock).mockClear();
    const result = await service.send(3, first.id, { text: 'Pay my electricity bill', key: 'electricity' });
    expect(result.category).toBe('network');
    expect(result.messages.at(-1)?.content).toMatch(/WANCOM.+billing/);
    expect(billing.getSupportBilling).not.toHaveBeenCalled();
    expect(triage).not.toHaveBeenCalled();
  });

  it.each(['My outside fibre cable is broken', 'Meri fiber cable toot gayi hai'])('automatically submits a confirmed line fault once: %s', async (text) => {
    const { service, field } = fixture();
    const result = await service.create(3, { text, key: 'confirmed-line' });
    expect(result.state).toBe('awaiting_assignment');
    expect(field.mock.calls.filter(([action]) => action === 'assign')).toEqual([['assign', { ticketId: result.id }]]);
    expect(triage).not.toHaveBeenCalled();
  });
  it('recovers after a refusal and keeps answering after automatic dispatch', async () => {
    const { service, field, billing } = fixture();
    const start = await service.create(3, { text: 'My outside fibre cable is broken', key: 'line' });
    const denied = await service.send(3, start.id, { text: 'Biryani kese banti hai?', key: 'recipe' });
    expect(denied.messages.at(-1)?.content).toContain('sirf WANCOM');
    billing.getSupportBilling.mockResolvedValue({ currentlyDuePkr: 0, openInvoiceCount: 0 });
    const bill = await service.send(3, start.id, { text: 'How much do I owe?', key: 'balance' });
    expect(bill.messages.at(-1)?.content).toContain('no outstanding balance');
    expect(bill.category).toBe('network');
    const status = await service.send(3, start.id, { text: 'Technician kab aayega?', key: 'progress' });
    expect(status.messages.at(-1)?.content).toContain('visit ki request');
    expect(field.mock.calls.filter(([action]) => action === 'assign')).toHaveLength(1);
  });

  it.each(['scheduled', 'queued', null])('requests dispatch on the first network complaint and reports the saved assignment state (%s)', async (status) => {
    const { service, field, billing } = fixture();
    const technician = { name: 'Fixture technician', employeeCode: 'T-99' };
    field.mockImplementation(async (action) => action === 'status'
      ? status ? [{ supportTicketId: 9, status, jobNumber: 'J-9', ...(status === 'scheduled' ? { technician } : {}) }] : null
      : []);
    (triage as jest.Mock).mockResolvedValue({ category: 'network', reply: 'Check the router lights.', visit: false });
    const input = { text: 'Mera internet nahi chal raha', key: 'network' };
    const dispatched = await service.create(3, input);
    const ticket = dispatched;
    expect(triage).not.toHaveBeenCalled();
    const outOfScope = await service.send(3, ticket.id, { text: 'Biryani ki recipe do', key: 'recipe-2' });
    if (status === 'scheduled') {
      expect(dispatched.messages).toHaveLength(2);
      expect(outOfScope.messages).toEqual(dispatched.messages);
      expect(outOfScope.messages.at(-1)?.content).toBe('Your ticket is already assigned. Our staff will contact you shortly.');
      expect(field.mock.calls.filter(([action]) => action === 'assign')).toHaveLength(1);
      return;
    }
    expect(outOfScope.messages.at(-1)?.content).toContain('sirf WANCOM');
    expect(dispatched.state).toBe(status ?? 'awaiting_assignment');
    expect(dispatched.technician).toEqual(status === 'scheduled' ? technician : undefined);
    expect(dispatched.fieldUnavailable).toBe(status === null);
    await service.send(3, ticket.id, input);
    const complaint = await service.send(3, ticket.id, { text: 'Acha meri complaint register kardo please', key: 'status' });
    expect(complaint.messages.at(-1)?.content).toContain(ticket.number);
    billing.getSupportBilling.mockResolvedValue({ advance: { latestAdvancePkr: 500, availableCreditPkr: 200 } });
    const advance = await service.send(3, ticket.id, { text: 'Mene advance payment ki hai?', key: 'advance' });
    expect(advance.messages.at(-1)?.content).toMatch(/500.*200/);
    expect(advance.category).toBe('network');
    expect(field.mock.calls.filter(([action]) => action === 'assign')).toHaveLength(1);
  });

  it('saves verified bill and reported device details before requesting dispatch', async () => {
    const { service, billing, field, supportTicket } = fixture();
    billing.getSupportBilling.mockResolvedValue({
      currentlyDuePkr: 0, openInvoiceCount: 0, invoice: { status: 'paid', items: [] },
    });
    field.mockImplementation(async (action) => action === 'status'
      ? [{ supportTicketId: 9, jobNumber: 'J-9', status: 'scheduled' }] : []);
    const ticket = await service.create(3, {
      text: 'My internet is not working, only on my phone. Other devices work.',
      key: 'paid-single-device',
    });
    expect(billing.getSupportBilling).toHaveBeenCalledWith(3, true, false);
    expect(ticket.messages.map(({ content }) => content)).toEqual([
      'I checked your bill and confirmed it is paid. Based on your report, the issue is affecting only your device. I’m sending your network ticket for technician assignment.',
      'Your ticket is already assigned. Our staff will contact you shortly.',
    ]);
    expect(supportTicket.updateMany.mock.invocationCallOrder[0]).toBeLessThan(field.mock.invocationCallOrder[0]);
  });

  it.each(['What is DNS?', 'How do I change my router name?', 'If my internet is down, what should I do?'])(
    'answers an informational network question without dispatch: %s', async (text) => {
      const { service, field } = fixture();
      (triage as jest.Mock).mockResolvedValue({ category: 'network', reply: 'Here is how it works.', source: 'model', visit: false });
      const ticket = await service.create(3, { text, key: 'info' });
      expect(ticket.state).toBe('open');
      expect(field).not.toHaveBeenCalled();
    },
  );

  it('dispatches a follow-up classified as a network fault after off-topic recovery', async () => {
    const { service, field } = fixture();
    (triage as jest.Mock).mockResolvedValue({ category: 'network', reply: 'I can check your connection.', source: 'model', visit: false });
    const ticket = await service.create(3, { text: 'I have a question about my router', key: 'question' });
    await service.send(3, ticket.id, { text: 'Tell me a joke', key: 'off-topic' });
    const result = await service.send(3, ticket.id, { text: 'It is not working', key: 'fault' });
    expect(result.state).toBe('awaiting_assignment');
    expect(field).toHaveBeenCalledWith('assign', { ticketId: ticket.id });
  });

  it('submits the damage report during a billing lookup failure', async () => {
    const { service, field, billing } = fixture();
    billing.getSupportBilling.mockRejectedValueOnce(new Error('MCP offline'));
    const result = await service.create(3, { text: 'Fibre ki taar kat gai hai', key: 'billing-offline' });
    expect(result.messages.at(-1)?.content).not.toMatch(/paid|device|unavailable/i);
    expect(result.state).toBe('awaiting_assignment');
    expect(field).toHaveBeenCalledWith('assign', { ticketId: result.id });
    expect(triage).not.toHaveBeenCalled();
  });

  it('stops automatic dispatch for a verified billing suspension', async () => {
    const { service, db, field, billing } = fixture();
    db.customer.findUnique.mockResolvedValue({ status: 'suspended' });
    Object.assign(db, { customerHistory: { findFirst: async () => ({
      detail: { source: 'billing-service', to: 'suspended', reason: 'Grace period exceeded for invoice WCM-HOLD' },
    }) } });
    billing.getSupportBilling.mockResolvedValue({ supportSuspensions: [{ invoiceNumber: 'WCM-HOLD' }] });
    const result = await service.create(3, { text: 'Meri fibre cable kat gai hai', key: 'hold' });
    expect(result.state).toBe('open');
    expect(result.paymentRequired).toBe(true);
    expect(field).not.toHaveBeenCalled();
  });

  it('stores actual model text and source, with a recommendation but no unconfirmed dispatch', async () => {
    (triage as jest.Mock).mockResolvedValue({ category: 'network', reply: 'The red LOS may need a visit. Would you like one?', source: 'model', model: 'fixture-model', reason: 'validated', visit: false, visitRecommended: true });
    const { service, field, supportTicket } = fixture();
    const result = await service.create(3, { text: 'What does the router LOS indicator mean?', key: 'fixture-network' });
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
  it('answers current package questions from the authenticated account without inference', async () => {
    const { service, db, billing, field } = fixture();
    const offer = { id: 9, name: 'Offer', type: 'percentage', value: 10, isActive: true, startsAt: null, endsAt: null };
    const basic = { id: 1, name: '10MBPS', pricePkr: 1000, discounts: [] };
    const faster = { id: 2, name: '25MBPS', pricePkr: 2000, discounts: [offer] };
    db.customer.findUnique.mockResolvedValueOnce({ package: basic, activeDiscount: { ...offer, packageId: 1, value: 20 } })
      .mockResolvedValueOnce({ package: faster });
    const fixedOffer = { ...offer, id: 10, type: 'fixed', value: 300 };
    const fastest = { id: 3, name: '50MBPS', pricePkr: 3000, discounts: [fixedOffer] };
    db.package.findMany.mockResolvedValue([basic, faster, fastest]);
    const ticket = await service.create(3, { text: 'What is my current package price?', key: 'english-package' });
    expect(ticket.messages.at(-1)?.content).toBe(
      'Your current internet package is 10MBPS — PKR 800 per month.\n\nOther available packages\n• 25MBPS — Original price PKR 2,000 per month · 10% discount · Final price PKR 1,800 per month\n• 50MBPS — Original price PKR 3,000 per month · PKR 300 discount · Final price PKR 2,700 per month',
    );
    const followUp = await service.send(3, ticket.id, { text: 'Kon kon se packages available hain?', key: 'roman-package' });
    expect(followUp.messages.at(-1)?.content).toBe(
      'Aap ka current internet package 25MBPS hai — PKR 1,800 mahina.\n\nDoosre available packages\n• 10MBPS — Asal price PKR 1,000 mahina · Koi discount nahi · Aakhri price PKR 1,000 mahina\n• 50MBPS — Asal price PKR 3,000 mahina · PKR 300 discount · Aakhri price PKR 2,700 mahina',
    );
    expect(db.customer.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 3 } }));
    expect(db.package.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { isActive: true, retiredAt: null } }));
    expect(billing.getSupportBilling).not.toHaveBeenCalled();
    expect(triage).not.toHaveBeenCalled();
    expect(field).not.toHaveBeenCalled();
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
    expect((await service.create(3, { text: 'Explain my router lights', key: 'fixture-unverified' })).aiStatus).toBe('unverified');
  });

  it('shows queued status on consent and only displays an assignment after dispatch reports it', async () => {
    const actualTriage = jest.requireActual<typeof import('./triage')>('./triage').triage;
    const { service, field } = fixture();
    (triage as jest.Mock).mockResolvedValueOnce({
      category: 'network', reply: 'Would you like a technician visit?', source: 'model',
      visitRecommended: true, visit: false,
    }).mockImplementationOnce(actualTriage);
    const ticket = await service.create(3, { text: 'What does the router LOS indicator mean?', key: 'offer' });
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
