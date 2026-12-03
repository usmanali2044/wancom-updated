import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { customerIdentity } from '../auth/customer-identity';

const db = new PrismaClient();

async function backfill() {
  return db.$transaction(async (tx) => {
    const customers = await tx.customer.findMany({
      select: { id: true, username: true, email: true, radiusUsername: true, radiusProfile: { select: { customerId: true } } },
    });
    const reserved = new Map<string, number>();
    for (const row of customers) {
      reserved.set(row.username.toLowerCase(), row.id);
      if (row.radiusUsername) reserved.set(row.radiusUsername.toLowerCase(), row.id);
    }
    const updates: { id: number; data: Prisma.CustomerUpdateInput }[] = [];
    const skipped: number[] = [];
    for (const row of customers) {
      if (!row.email) continue;
      let identity: ReturnType<typeof customerIdentity>;
      try {
        identity = customerIdentity(row.email);
      } catch {
        skipped.push(row.id);
        continue;
      }
      const owner = reserved.get(identity.username);
      if (owner !== undefined && owner !== row.id) {
        skipped.push(row.id);
        continue;
      }
      reserved.set(identity.username, row.id);
      if (row.username === identity.username && row.email === identity.email) continue;
      updates.push({
        id: row.id,
        data: {
          ...identity,
          radiusUsername: row.radiusUsername ?? (row.radiusProfile && row.username !== identity.username ? row.username : null),
        },
      });
    }
    for (const { id, data } of updates) await tx.customer.update({ where: { id }, data });
    return { updated: updates.length, skipped };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

backfill().then(({ updated, skipped }) => {
  console.log(`Updated ${updated} customer usernames. Conflicting or unsupported customer IDs: ${skipped.join(', ') || 'none'}.`);
}).catch(() => {
  console.error('Username backfill failed. Check the Prisma schema and duplicate customer emails.');
  process.exitCode = 1;
}).finally(() => db.$disconnect());
