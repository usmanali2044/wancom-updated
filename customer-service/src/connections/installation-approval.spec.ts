import { ConnectionsService } from './connections.service';
jest.mock('../mail/mail.service', () => ({ MailService: class {} }));
jest.mock('../network/network.service', () => ({ NetworkService: class {} }));
jest.mock('../auth/password-setup.service', () => ({ PasswordSetupService: class {} }));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
describe('Manager installation approval boundary', () => {
  const originalFetch = global.fetch; const originalBase = process.env.ADMIN_SERVICE_URL; const originalSecret = process.env.INTERNAL_SERVICE_SECRET;
  afterEach(() => { global.fetch = originalFetch; if (originalBase === undefined) delete process.env.ADMIN_SERVICE_URL; else process.env.ADMIN_SERVICE_URL = originalBase; if (originalSecret === undefined) delete process.env.INTERNAL_SERVICE_SECRET; else process.env.INTERNAL_SERVICE_SECRET = originalSecret; });
  function fixture() {
    const row = { id: 'fixture', cnic: null, customerId: 3, customer: { passwordHash: 'already-set', status: 'suspended' }, package: { name: 'Fixture plan', pricePkr: 1500, discounts: [] }, monthlyPricePkr: 1500, installationFeePkr: 1800, activatedAt: null };
    const db = { connectionRequest: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findFirst: jest.fn().mockResolvedValue(row) } };
    const setup = { send: jest.fn() };
    return { db, setup, service: new ConnectionsService(db as any, {} as any, {} as any, setup as any) };
  }
  it('blocks direct installation calls without the manager and technician completion reference', async () => {
    const { db, service } = fixture();
    await expect(service.install('fixture', {})).rejects.toMatchObject({ status: 409 });
    expect(db.connectionRequest.updateMany).not.toHaveBeenCalled();
  });
  it('fails closed when field approval is missing or unavailable', async () => {
    process.env.ADMIN_SERVICE_URL = 'http://127.0.0.1:3011'; process.env.INTERNAL_SERVICE_SECRET = 'test-secret';
    global.fetch = jest.fn().mockResolvedValue({ ok: false });
    const { db, service } = fixture();
    await expect(service.install('fixture', { branchIds: [4], actorId: 2, technicianJobId: 8 })).rejects.toMatchObject({ status: 409 });
    expect(db.connectionRequest.updateMany).not.toHaveBeenCalled();
  });
  it('records installation within the verified branch and keeps password delivery idempotent', async () => {
    process.env.ADMIN_SERVICE_URL = 'http://127.0.0.1:3011'; process.env.INTERNAL_SERVICE_SECRET = 'test-secret';
    global.fetch = jest.fn().mockResolvedValue({ ok: true });
    const { db, setup, service } = fixture();
    const result = await service.install('fixture', { branchIds: [4], actorId: 2, technicianJobId: 8 });
    expect(result.changed).toBe(true);
    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/installation-proof'), expect.objectContaining({ body: JSON.stringify({ jobId: 8, connectionId: 'fixture', actorId: 2 }) }));
    expect(db.connectionRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'fixture', branchId: { in: [4] }, status: 'approved', installedAt: null }, data: { installedAt: expect.any(Date) } });
    expect(setup.send).not.toHaveBeenCalled();
  });
});
