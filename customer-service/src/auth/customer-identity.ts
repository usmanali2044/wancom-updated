import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export function customerIdentity(value: unknown) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const match = /^([a-z0-9._+-]{1,64})@[^\s@]+\.[^\s@]+$/.exec(email);
  if (!match || email.length > 120) {
    throw new BadRequestException('Enter a valid email with letters, digits, dots, underscores, hyphens or plus signs before @');
  }
  return { email, username: match[1] };
}

export async function assertAvailableIdentity(db: Pick<Prisma.TransactionClient, 'customer'>, identity: ReturnType<typeof customerIdentity>) {
  const taken = await db.customer.findFirst({
    where: { OR: [{ email: identity.email }, { username: identity.username }, { radiusUsername: identity.username }] },
    select: { id: true },
  });
  if (taken) throw identityConflict();
}

export function identityConflict() {
  return new ConflictException('This email or its username is already in use. Use an email with a different name before @.');
}
