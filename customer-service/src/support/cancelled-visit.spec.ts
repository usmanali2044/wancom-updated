import { SupportService } from './support.service';
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('../billing/billing.client', () => ({ BillingClient: class {} }));

describe('Cancelled visits keep customer complaints open', () => {
  function fixture() {
    const row = { id: 7, customerId: 3, status: 'visit_requested', category: 'network', messages: [], revision: 1 };
    const db = { supportTicket: { findFirst: jest.fn().mockResolvedValue(row), updateMany: jest.fn() } };
    const service = new SupportService(db as any);
    const field = jest.spyOn(service as any, 'field').mockResolvedValue([{ supportTicketId: 7, jobNumber: 'TEST-7', status: 'cancelled' }]);
    return { service, db, field };
  }

  it('shows an unresolved complaint awaiting another assignment', async () => {
    const { service, db } = fixture();
    const result = await service.get(3, 7);
    expect(result.state).toBe('awaiting_assignment');
    expect(db.supportTicket.updateMany).not.toHaveBeenCalled();
  });

  it('does not treat a cancelled visit as completed work when resolving', async () => {
    const { service, db } = fixture();
    await expect(service.resolve(3, 7)).rejects.toMatchObject({ status: 409 });
    expect(db.supportTicket.updateMany).not.toHaveBeenCalled();
  });

  it('allows requesting another visit for the open complaint', async () => {
    const { service, field } = fixture();
    await service.visit(3, 7);
    expect(field).toHaveBeenCalledWith('assign', { ticketId: 7 });
  });
});
