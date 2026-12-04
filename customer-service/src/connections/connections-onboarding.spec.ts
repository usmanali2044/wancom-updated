import { ConnectionsService } from './connections.service';
import { InternalBillingService } from '../internal-billing/internal-billing.service';

jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('../mail/mail.service', () => ({ MailService: class {} }));
jest.mock('../network/network.service', () => ({ NetworkService: class {} }));
jest.mock('../auth/password-setup.service', () => ({ PasswordSetupService: class {} }));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('Installation without a PPPoE prerequisite', () => {
  const connection = { id: 'fixture-request', installedAt: new Date(), initialInvoiceId: 7, activatedAt: null,
    monthlyPricePkr: 1500, installationFeePkr: 1800, quotedOffer: null };
  const customer = { id: 1, username: 'fixture', status: 'suspended', expiresAt: null, connectionRequest: connection,
    radiusProfile: null, packageId: 1, package: { id: 1, name: '10 Mbps', pricePkr: 1500, installationFeePkr: 1800, isActive: true, durationMonths: 1, discounts: [] }, addons: [] };

  function fixture(row = customer) {
    const tx = {
      $queryRaw: jest.fn(),
      customer: { findUnique: jest.fn().mockResolvedValue(row), update: jest.fn().mockImplementation(({ data }) => ({ ...row, ...data })) },
      customerHistory: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
      connectionRequest: { update: jest.fn() },
    };
    const db = {
      customer: { findUnique: jest.fn().mockResolvedValue(row) },
      connectionRequest: { findFirst: jest.fn().mockResolvedValue({ ...connection, customerId: 1, customer: row }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      $transaction: jest.fn((fn) => fn(tx)),
    };
    return { tx, db, billing: new InternalBillingService(db as any, {} as any), connections: new ConnectionsService(db as any, {} as any, {} as any, {} as any) };
  }

  it('allows an installed connection to reach initial billing without network credentials', async () => {
    const { connections, billing } = fixture();
    await expect(connections.invoiceTarget(connection.id, {})).resolves.toEqual({ customerId: 1 });
    expect((await billing.billingSnapshot(1)).connectionReadyForInvoice).toBe(true);
    await expect(billing.registerInitialInvoice(1, 7)).resolves.toEqual({ ok: true });
  });

  it('still requires installation before issuing the initial invoice', async () => {
    const { connections, billing, db } = fixture();
    db.connectionRequest.findFirst.mockResolvedValue({ ...connection, installedAt: null, customerId: 1 });
    await expect(connections.invoiceTarget(connection.id, {})).rejects.toMatchObject({ status: 409 });
    db.customer.findUnique.mockResolvedValue({ ...customer, connectionRequest: { ...connection, installedAt: null } });
    expect((await billing.billingSnapshot(1)).connectionReadyForInvoice).toBe(false);
  });

  it('activates an installed customer after the linked initial invoice is settled, without PPPoE', async () => {
    const { billing, tx } = fixture();
    expect((await billing.renewalApplied(1, { invoiceId: 7 })).status).toBe('active');
    expect(tx.connectionRequest.update).toHaveBeenCalledWith({ where: { id: connection.id }, data: { activatedAt: expect.any(Date) } });
  });

  it.each([undefined, 8])('rejects activation without the matching initial invoice: %s', async (invoiceId) => {
    const { billing, tx } = fixture();
    await expect(billing.renewalApplied(1, { invoiceId })).rejects.toMatchObject({ status: 409 });
    expect(tx.customer.update).not.toHaveBeenCalled();
  });

  it('rejects first activation before installation or for an inactive package', async () => {
    for (const row of [{ ...customer, connectionRequest: { ...connection, installedAt: null } }, { ...customer, package: { ...customer.package, isActive: false } }]) {
      const { billing, tx } = fixture(row as typeof customer);
      await expect(billing.renewalApplied(1, { invoiceId: 7 })).rejects.toMatchObject({ status: 409 });
      expect(tx.customer.update).not.toHaveBeenCalled();
    }
  });
});
