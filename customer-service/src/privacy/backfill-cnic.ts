import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { cnicKey, connectionDuplicateKey, customerCnic, encryptCnic, normalizeCnic } from './cnic';

const db = new PrismaClient();

async function backfill() {
  cnicKey('cnic encryption v1');
  let customers = 0;
  let requests = 0;
  for (;;) {
    const rows = await db.customer.findMany({
      where: { cnic: { not: null }, NOT: { cnic: { startsWith: 'v1:' } } },
      select: { id: true, cnic: true }, orderBy: { id: 'asc' }, take: 500,
    });
    if (!rows.length) break;
    await db.$transaction(rows.map(({ id, cnic }) => db.customer.updateMany({
      where: { id, cnic }, data: customerCnic(normalizeCnic(cnic) ?? cnic),
    })));
    customers += rows.length;
  }
  for (;;) {
    const rows = await db.connectionRequest.findMany({
      where: { cnic: { not: null }, NOT: { cnic: { startsWith: 'v1:' } } },
      select: { id: true, cnic: true, areaId: true, address: true, duplicateKey: true },
      orderBy: { id: 'asc' }, take: 500,
    });
    if (!rows.length) break;
    await db.$transaction(rows.map((row) => {
      const value = normalizeCnic(row.cnic) ?? row.cnic!;
      return db.connectionRequest.updateMany({
        where: { id: row.id, cnic: row.cnic },
        data: {
          cnic: encryptCnic(value, 'connection'),
          duplicateKey: row.duplicateKey ? connectionDuplicateKey(value, row.areaId, row.address) : null,
        },
      });
    }));
    requests += rows.length;
  }
  const history = await db.$executeRaw`UPDATE customer_history SET detail = JSON_REMOVE(detail, '$.cnic')
    WHERE JSON_CONTAINS_PATH(detail, 'one', '$.cnic')`;
  console.log(`CNIC backfill: ${customers} customers, ${requests} applications, ${history} history entries cleaned.`);
}

backfill().catch(() => {
  console.error('Customer CNIC backfill failed. Check the database schema, connection and CNIC_ENCRYPTION_KEY.');
  process.exitCode = 1;
}).finally(() => db.$disconnect());
