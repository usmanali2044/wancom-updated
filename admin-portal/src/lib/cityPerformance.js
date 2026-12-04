export const reportMoney = (paisa) => new Intl.NumberFormat('en-PK', {
  style: 'currency', currency: 'PKR', currencyDisplay: 'code',
}).format(paisa / 100);

export function cityPerformance(city, { branch, branches, customers, sales }) {
  const sum = (rows, key) => rows.reduce((value, row) => value + row[key], 0);
  const cityBranches = branches.filter((branch) => branch.city === city);
  const branchIds = new Set(cityBranches.map(({ id }) => id));
  const belongsToCity = (row) => branch ? row.branchId === branch.id
    : (row.city || branches.find(({ id }) => id === row.branchId)?.city) === city;
  const subscriberGroups = customers.groups.filter(belongsToCity);
  const invoices = (sales.invoices ?? []).filter(belongsToCity);
  const collections = (rows, includes) => sum(rows.filter((row) => includes(row.branchId)), 'paisa');
  const thisMonth = sales.months.at(-1)?.rows ?? [];
  const period = new Intl.DateTimeFormat('en-PK', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const monthly = sales.months.map(({ period: key, rows, billed = [] }) => {
    const cityBills = billed.filter(belongsToCity);
    return {
      label: period.format(new Date(`${key}-01T00:00:00Z`)),
      paisa: collections(rows, (id) => branchIds.has(id)),
      billedPaisa: sum(cityBills, 'paisa'),
      invoices: sum(cityBills, 'count'),
    };
  });
  const countStatus = (status) => sum(subscriberGroups.filter((group) => group.status === status), 'count');
  return {
    city, branchName: branch?.name, monthly, includesTestPayments: sales.includesTestPayments,
    asOf: new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi' }).format(new Date(sales.asOf)) + ' PKT',
    subscribers: sum(subscriberGroups, 'count'),
    active: countStatus('active'), expired: countStatus('expired'), suspended: countStatus('suspended'),
    salesPaisa: collections(sales.allTime, (id) => branchIds.has(id)),
    monthPaisa: monthly.at(-1)?.paisa ?? 0,
    outstandingPaisa: sum(invoices.filter((row) => row.status !== 'paid'), 'balancePaisa'),
    paidInvoices: sum(invoices.filter((row) => row.status === 'paid'), 'count'),
    openInvoices: sum(invoices.filter((row) => row.status !== 'paid'), 'count'),
    branches: cityBranches.map(({ id, name }) => ({
      id, name, subscribers: sum(subscriberGroups.filter((row) => row.branchId === id), 'count'),
      monthPaisa: collections(thisMonth, (branchId) => branchId === id),
      salesPaisa: collections(sales.allTime, (branchId) => branchId === id),
    })).sort((a, b) => b.salesPaisa - a.salesPaisa || a.name.localeCompare(b.name)),
  };
}
