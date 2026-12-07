import { NetworkService } from './network.service';
import * as bcrypt from 'bcrypt';

jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('bcrypt', () => ({ compare: jest.fn().mockResolvedValue(true) }));

describe('Network access at paid expiry', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([0, -1000, 60_000])('uses paid expiry with a legacy grace value at offset %s', async (offset) => {
    const now = new Date('2026-12-07T10:00:00Z').getTime();
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const prisma = { customer: { findFirst: jest.fn().mockResolvedValue({
      status: 'active', expiresAt: new Date(now + offset), billingGraceDays: 3,
      package: { isActive: true, uploadKbps: 5000, downloadKbps: 10000 },
      radiusProfile: { passwordHash: 'fixture' },
    }) } };
    const network = new NetworkService(prisma as any, {} as any);
    const result = await network.authorize({ username: 'fixture', password: 'fixture-password' });
    expect(bcrypt.compare).toHaveBeenCalled();
    if (offset <= 0) expect(result).toEqual({ accepted: false });
    else expect(result).toMatchObject({ accepted: true, sessionTimeout: 60 });
  });
});
