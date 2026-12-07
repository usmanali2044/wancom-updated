import { verifiedPaymentHold } from './billing-access';
import { SupportService } from './support.service';
import { triage } from './triage';
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('../billing/billing.client', () => ({ BillingClient: class {} }));
jest.mock('./triage', () => ({ ...jest.requireActual('./triage'), triage: jest.fn() }));
const detail = { source: 'billing-service', to: 'suspended', reason: 'Grace period exceeded for invoice INV-1' };
const summary = { currentlyDuePkr: 2000, openInvoiceCount: 1, supportSuspensions: [{ invoiceNumber: 'INV-1' }] };
describe('Verified billing-first support', () => {
  beforeEach(() => { jest.clearAllMocks(); (triage as jest.Mock).mockResolvedValue({ category: 'network', reply: 'Which devices are affected?', visit: false, source: 'model' }); });
  test.each([
    ['active', detail, summary, false],
    ['suspended', detail, summary, true],
    ['suspended', { ...detail, source: 'admin' }, summary, false],
    ['suspended', null, summary, false],
    ['suspended', detail, { ...summary, supportSuspensions: [] }, false],
    ['expired', detail, summary, false],
    ['expired', { ...detail, to: 'expired' }, summary, true],
    ['suspended', { ...detail, reason: 'Manual maintenance' }, summary, false],
    ['suspended', detail, { currentlyDuePkr: 2000 }, false],
  ])('status %s requires matching current billing evidence', (status, history, bills, expected) => {
    expect(verifiedPaymentHold({ status }, history, bills)).toBe(expected);
  });
  function fixture(status = 'suspended') {
    let row: any;
    const db = {
      customer: { findUnique: jest.fn().mockResolvedValue({ status }) },
      customerHistory: { findFirst: jest.fn().mockResolvedValue({ detail }) },
      supportTicket: {
        findUnique: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0),
        create: jest.fn(async ({ data }) => (row = { id: 4, status: 'open', revision: 0, ...data })),
        findFirst: jest.fn(async () => row),
        updateMany: jest.fn(async ({ data }) => { row = { ...row, ...data, revision: row.revision + 1 }; return { count: 1 }; }),
      },
    };
    Object.assign(db, {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 3 }]),
      $transaction: async (work: (tx: typeof db) => unknown) => work(db),
    });
    const billing = { getSupportBilling: jest.fn().mockResolvedValue(summary) };
    const service = new SupportService(db as any, billing as any);
    const field = jest.spyOn(service as any, 'field').mockResolvedValue([]);
    return { service, db, billing, field };
  }
  it('checks a network complaint without billing keywords and emits an honest service notice without calling the paused model', async () => {
    const { service, billing, field } = fixture();
    const result = await service.create(3, { text: 'My internet is not working', key: 'network' });
    expect(billing.getSupportBilling).toHaveBeenCalledWith(3, true, false);
    expect(result.paymentRequired).toBe(true);
    expect(result.aiStatus).toBe('unknown');
    expect(result.messages.at(-1)).toMatchObject({ source: 'notice', content: expect.stringContaining('Please pay') });
    expect(triage).not.toHaveBeenCalled(); expect(field).not.toHaveBeenCalled();
    await expect(service.visit(3, 4)).rejects.toMatchObject({ status: 400 });
    expect(field).not.toHaveBeenCalled();
  });
  it('rechecks after payment and activation instead of retaining a stale hold', async () => {
    const { service, db, billing } = fixture();
    await service.create(3, { text: 'Mera internet nahi chal raha', key: 'first' });
    db.customer.findUnique.mockResolvedValue({ status: 'active' });
    billing.getSupportBilling.mockResolvedValue({ ...summary, currentlyDuePkr: 0, supportSuspensions: [] });
    const result = await service.send(3, 4, { text: 'Still not working', key: 'second' });
    expect(result.paymentRequired).toBe(false); expect(result.state).toBe('awaiting_assignment');
  });
  it('keeps technical support available when billing is down without inferring non-payment', async () => {
    const { service, billing } = fixture();
    billing.getSupportBilling.mockRejectedValue(new Error('offline'));
    const ticket = await service.create(3, { text: 'Internet is down', key: 'down' });
    expect(ticket.state).toBe('awaiting_assignment');
  });
  it('does not stop an active customer even if an old invoice still has a suspension flag', async () => {
    const { service, field } = fixture('active');
    const result = await service.create(3, { text: 'Internet is down', key: 'active' });
    expect(result.paymentRequired).toBe(false);
    expect(result.state).toBe('awaiting_assignment');
    expect(field).toHaveBeenCalledWith('assign', { ticketId: result.id });
    expect(triage).not.toHaveBeenCalled();
  });
});

test('recognizes the current overdue reason as well as older suspension history', () => {
  expect(verifiedPaymentHold({ status: 'suspended' }, { ...detail, reason: 'Payment overdue for invoice INV-1' },
    { supportSuspensions: [{ invoiceNumber: 'INV-1' }] })).toBe(true);
});
