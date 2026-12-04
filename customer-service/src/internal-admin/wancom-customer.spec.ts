import { InternalAdminService } from './internal-admin.service';
jest.mock('../network/network.service', () => ({ NetworkService: class {} }));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('../mail/mail.service', () => ({ hasDeliveryAddress: () => true }));
jest.mock('../privacy/cnic', () => ({ requireCnic: (s: string) => s, normalizeCnic: () => null, decryptCnic: (s: string) => s, customerCnic: (s: string) => ({ cnic: s, cnicLookup: 'fixture' }) }));
const input = { fullName: 'Fixture customer', email: 'fixture@example.test', phone: '03001234567', cnic: '12345-1234567-1', password: 'Fixture!Password', city: 'Rawalpindi', packageId: 1, managerId: 2, branchId: 7, areaId: 3, status: 'active' };
function fixture() {
  const tx = {
    $queryRaw: jest.fn(), package: { findUnique: jest.fn().mockResolvedValue({ id: 1, name: '10 Mbps', isActive: true, retiredAt: null, durationMonths: 1, downloadKbps: 10240 }) },
    customer: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockImplementation(({ data }) => ({ ...data, id: 99, cnic: null })) },
    customerHistory: { create: jest.fn() },
  };
  const db = { $transaction: jest.fn((fn) => fn(tx)), customer: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) } };
  const network = { provision: jest.fn() };
  return { tx, db, network, service: new InternalAdminService(db as any, network as any) };
}
test('WANCOM customers are created with a null dealer and no network provisioning', async () => {
  const { tx, network, service } = fixture();
  const result = await service.createCustomer({ ...input, dealerId: null });
  expect(result.id).toBe(99);
  expect(tx.customer.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ dealerId: null, branchId: 7, areaId: 3, city: 'Rawalpindi' }) }));
  const data = tx.customer.create.mock.calls[0][0].data;
  expect(data).not.toHaveProperty('nasIp'); expect(data).not.toHaveProperty('framedIp'); expect(data).not.toHaveProperty('radiusProfile');
  expect(network.provision).not.toHaveBeenCalled();
});
test('dealer customer creation retains an explicit valid dealer ID for its separate flow', async () => {
  const { tx, service } = fixture(); await service.createCustomer({ ...input, dealerId: 8 });
  expect(tx.customer.create.mock.calls[0][0].data.dealerId).toBe(8);
});
test('invalid branch, area and non-null dealer IDs are rejected before persistence', async () => {
  for (const fields of [{ branchId: 0 }, { areaId: -1 }, { dealerId: 0 }]) {
    const { db, service } = fixture(); await expect(service.createCustomer({ ...input, ...fields })).rejects.toMatchObject({ status: 400 });
    expect(db.$transaction).not.toHaveBeenCalled();
  }
});
test('WANCOM customer listing filters out dealer-owned customers', async () => {
  const { db, service } = fixture(); await service.customers({ ownership: 'wancom', cities: ['Rawalpindi'], branchIds: [7] });
  expect(db.customer.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { dealerId: null, city: { in: ['Rawalpindi'] }, branchId: { in: [7] } } }));
});
