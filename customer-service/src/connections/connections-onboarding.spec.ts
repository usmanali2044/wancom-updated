import { Prisma } from '@prisma/client';
import { ConnectionsService } from './connections.service';
import { InternalBillingService } from '../internal-billing/internal-billing.service';

jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('../mail/mail.service', () => ({ MailService: class {} }));
jest.mock('../network/network.service', () => ({ NetworkService: class {} }));
jest.mock('../auth/password-setup.service', () => ({ PasswordSetupService: class {} }));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('../privacy/cnic', () => ({
  ...jest.requireActual('../privacy/cnic'),
  encryptCnic: (cnic: string) => cnic,
  connectionDuplicateKey: () => 'fixture-duplicate-key',
  decryptCnic: (cnic: string) => cnic,
}));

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

it('submits a staff application without a pin, keeps it pending, and returns the same request on retry', async () => {
  const application = {
    submissionKey: 'd9afb03a-49d2-4a2f-a1e5-65bd5e585a11',
    fullName: 'Fixture applicant', email: 'fixture@example.test', phone: '03001234567',
    address: '123 Fixture Street', cnic: '12345-1234567-1',
    latitude: null, longitude: null, city: 'Rawalpindi', dealerId: null,
    branchId: 7, areaId: 3, areaName: 'Fixture area', packageId: 1,
  };
  const request = {
    findUnique: jest.fn().mockResolvedValue(null),
    findFirst: jest.fn().mockResolvedValue(null),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockImplementation(({ data }) => ({ ...data, status: 'submitted' })),
  };
  const db = {
    $queryRaw: jest.fn(),
    package: { findUnique: jest.fn().mockResolvedValue({
      isActive: true, retiredAt: null, pricePkr: new Prisma.Decimal(1500), installationFeePkr: new Prisma.Decimal(1000),
      downloadKbps: 10240, uploadKbps: 5120,
    }) },
    packageDiscount: { findMany: jest.fn().mockResolvedValue([]) },
    customer: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    connectionRequest: request,
    $transaction: jest.fn((fn) => fn(db)),
  };
  const mail = { sendConnectionReceipt: jest.fn().mockResolvedValue(undefined) };
  const service = new ConnectionsService(db as any, mail as any, {} as any, {} as any);
  for (const phone of ['0300123456', '030012345678', '0300123456a']) {
    await expect(service.submit({ ...application, phone })).rejects.toMatchObject({ status: 400 });
  }
  const result = await service.submit(application);
  expect(result.status).toBe('submitted');
  expect(db.customer.create).not.toHaveBeenCalled();
  const stored = request.create.mock.results[0].value;
  request.findUnique.mockResolvedValue(stored);
  await expect(service.submit(application)).resolves.toEqual({ reference: result.reference, status: 'submitted', receiptSent: null });
  expect(request.create).toHaveBeenCalledTimes(1);
  expect(mail.sendConnectionReceipt).toHaveBeenCalledTimes(1);
});
