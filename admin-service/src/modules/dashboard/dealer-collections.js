import { prisma } from '../../lib/prisma.js';

const verifiedBandwidth = { verificationStatus: 'verified', bandwidthBillId: { not: null } };
const paisa = (amount) => amount ? amount.mul(100).toNumber() : 0;

function sumRows(rows) {
  return rows.reduce((sum, row) => sum + row.paisa, 0);
}

async function dealerGroups(where) {
  const groups = await prisma.dealerIspPayment.groupBy({
    by: ['dealerId'], where, _sum: { amount: true }, _count: { _all: true },
  });
  const dealers = await prisma.dealer.findMany({
    where: { id: { in: groups.map(({ dealerId }) => dealerId) } },
    select: { id: true, businessName: true, city: true },
  });
  const byId = new Map(dealers.map((dealer) => [dealer.id, dealer]));
  return groups.map(({ dealerId, _sum, _count }) => ({
    dealerId, name: byId.get(dealerId)?.businessName ?? `Dealer #${dealerId}`,
    city: byId.get(dealerId)?.city, count: _count._all, paisa: paisa(_sum.amount),
  })).sort((a, b) => b.paisa - a.paisa || a.name.localeCompare(b.name));
}

export async function companyDealerCollections(sales) {
  const asOf = new Date(sales.asOf);
  const boundaries = sales.months.map(({ period }) => new Date(`${period}-01T00:00:00+05:00`));
  const [dealers, ...months] = await Promise.all([
    dealerGroups({ ...verifiedBandwidth, verifiedAt: { lt: asOf } }),
    ...boundaries.map((start, index) => prisma.dealerIspPayment.aggregate({
      where: { ...verifiedBandwidth, verifiedAt: { gte: start, lt: boundaries[index + 1] ?? asOf } },
      _sum: { amount: true },
    })),
  ]);
  return {
    dealers, totalPaisa: sumRows(dealers),
    months: sales.months.map(({ period }, index) => ({ period, paisa: paisa(months[index]._sum.amount) })),
  };
}

export async function cityDealerCollections(city, start, end) {
  const dealers = await dealerGroups({ ...verifiedBandwidth, dealer: { city }, verifiedAt: { gte: start, lt: end } });
  return { dealers, totalPaisa: sumRows(dealers) };
}
