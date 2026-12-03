import * as bcrypt from 'bcrypt';
import type { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import type { MailService } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { PasswordSetupService } from './password-setup.service';

jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('../mail/mail.service', () => ({
  MailService: class {},
  hasDeliveryAddress: (email: string) => email?.includes('@'),
}));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('PasswordSetupService', () => {
  const invite = { customerId: 1, expiresAt: new Date(Date.now() + 60_000) };
  const customer = { username: 'fixture', email: 'customer@example.test', passwordHash: null, radiusProfile: null };
  const token = 'a'.repeat(43);
  const password = 'ExamplePassword!23';

  function fixture() {
    const tx = {
      $queryRaw: jest.fn(),
      customer: { findUnique: jest.fn().mockResolvedValue(customer), findUniqueOrThrow: jest.fn().mockResolvedValue(customer), update: jest.fn() },
      customerPasswordSetup: {
        findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      passwordResetToken: { updateMany: jest.fn() },
      customerHistory: { create: jest.fn() },
    };
    const db = {
      $transaction: jest.fn((fn) => fn(tx)),
      customerPasswordSetup: { findUnique: jest.fn().mockResolvedValue(invite), deleteMany: jest.fn() },
    };
    const mail = { sendPasswordSetup: jest.fn().mockResolvedValue(undefined) };
    const service = new PasswordSetupService(db as unknown as PrismaService, mail as unknown as MailService,
      { get: () => 'https://portal.example.test' } as unknown as ConfigService);
    return { service, tx, db, mail };
  }

  it('emails a 24-hour link and stores only its hash', async () => {
    const { service, tx, mail } = fixture();
    expect(await service.send(1)).toBe(true);
    const [, username, link] = mail.sendPasswordSetup.mock.calls[0];
    const url = new URL(link);
    const issued = tx.customerPasswordSetup.upsert.mock.calls[0][0].create;
    expect(username).toBe(customer.username);
    expect(url.pathname).toBe('/set-password');
    expect(url.search).toBe('');
    expect(issued.tokenHash).toBe(createHash('sha256').update(url.hash.slice(1)).digest('hex'));
    expect(+issued.expiresAt - +issued.issuedAt).toBe(24 * 60 * 60 * 1000);
  });

  it('permits retry after SMTP failure', async () => {
    const { service, db, mail } = fixture();
    mail.sendPasswordSetup.mockRejectedValue(new Error('SMTP unavailable'));
    expect(await service.send(1)).toBe(false);
    expect(db.customerPasswordSetup.deleteMany).toHaveBeenCalledWith({
      where: { customerId: 1, tokenHash: expect.stringMatching(/^[a-f\d]{64}$/) },
    });
  });

  it('rejects rapid resends and existing password accounts', async () => {
    const { service, tx, mail } = fixture();
    tx.customerPasswordSetup.findUnique.mockResolvedValue({ issuedAt: new Date() });
    await expect(service.send(1)).rejects.toMatchObject({ status: 429 });
    tx.customer.findUniqueOrThrow.mockResolvedValue({ ...customer, passwordHash: 'already set' });
    await expect(service.send(1)).rejects.toMatchObject({ status: 409 });
    expect(mail.sendPasswordSetup).not.toHaveBeenCalled();
  });

  it('leaves the link usable on mismatch or byte-length validation failure', async () => {
    const { service, db } = fixture();
    await expect(service.complete(token, password, 'different')).rejects.toMatchObject({ status: 400 });
    const long = '🔒'.repeat(20);
    await expect(service.complete(token, long, long)).rejects.toMatchObject({ status: 400 });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('rejects expired and consumed links', async () => {
    const { service, db, tx } = fixture();
    db.customerPasswordSetup.findUnique.mockResolvedValueOnce({ ...invite, expiresAt: new Date(0) });
    await expect(service.complete(token, password, password)).rejects.toMatchObject({ status: 400 });
    tx.customerPasswordSetup.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.complete(token, password, password)).rejects.toMatchObject({ status: 400 });
    expect(tx.customer.update).not.toHaveBeenCalled();
  });

  it('saves a bcrypt hash and consumes the token within the same transaction', async () => {
    const { service, tx } = fixture();
    expect(await service.complete(token, password, password)).toEqual({ ok: true, username: customer.username });
    const update = tx.customer.update.mock.calls[0][0];
    expect(await bcrypt.compare(password, update.data.passwordHash)).toBe(true);
    expect(tx.customerPasswordSetup.deleteMany).toHaveBeenCalled();
    expect(tx.passwordResetToken.updateMany).toHaveBeenCalled();
  });
});
