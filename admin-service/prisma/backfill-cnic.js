import 'dotenv/config';
import { prisma } from '../src/lib/prisma.js';
import { encryptDealerCnic } from '../src/lib/dealer-cnic.js';

async function backfill() {
  encryptDealerCnic('');
  let dealers = 0;
  for (;;) {
    const rows = await prisma.dealer.findMany({
      where: { cnic: { not: null }, NOT: { cnic: { startsWith: 'v1:' } } },
      select: { id: true, cnic: true }, orderBy: { id: 'asc' }, take: 500,
    });
    if (!rows.length) break;
    await prisma.$transaction(rows.map(({ id, cnic }) => prisma.dealer.updateMany({
      where: { id, cnic },
      data: { cnic: encryptDealerCnic(cnic.trim().replace(/^(\d{5})-?(\d{7})-?(\d)$/, '$1-$2-$3')) },
    })));
    dealers += rows.length;
  }
  const audit = await prisma.$executeRaw`UPDATE audit_logs SET detail = JSON_REMOVE(detail, '$.cnic')
    WHERE action = 'customer.updated' AND JSON_CONTAINS_PATH(detail, 'one', '$.cnic')`;
  console.log(`CNIC backfill: ${dealers} dealers, ${audit} audit entries cleaned.`);
}

backfill().catch(() => {
  console.error('Admin CNIC backfill failed. Check the database schema, connection and CNIC_ENCRYPTION_KEY.');
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
