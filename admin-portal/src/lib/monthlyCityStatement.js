import { reportMoney } from './cityPerformance.js';

const dates = new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeZone: 'Asia/Karachi' });
const months = new Intl.DateTimeFormat('en-PK', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const methods = {
  cash: 'Cash', cheque: 'Cheque', bank_transfer: 'Bank transfer', jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa', safepay_sandbox: 'Safepay (Test Mode)', demo_card: 'Demo card (Test Mode)', stripe: 'Stripe (Test Mode)',
};

export function monthlyCityStatement(data) {
  const { billing, growth, branches, month, partial, asOf, wholesale } = data;
  const branchNames = new Map(branches.map(({ id, name }) => [id, name]));
  const branchName = (id) => branchNames.get(id) ?? (id == null ? 'Unassigned' : `Branch #${id}`);
  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
  const subscriberPaisa = sum(billing.payments, 'paisa');
  const monthLabel = months.format(new Date(`${month}-01T00:00:00Z`));
  const growthByBranch = new Map(growth.map((row) => [row.branchId, row]));
  const growthBranches = new Set([...branchNames.keys(), ...growthByBranch.keys()]);
  return {
    title: monthLabel + (partial ? ' (month to date)' : ''),
    asOf: dates.format(new Date(asOf)),
    comparison: [
      { label: monthLabel, billed: sum(billing.invoices, 'billedPaisa'), collected: subscriberPaisa },
      { label: partial ? 'Prior month, same elapsed period' : 'Prior full month', billed: billing.prior.billedPaisa, collected: billing.prior.collectedPaisa },
    ],
    tables: [
      ...(wholesale ? [
        {
          title: 'Total collections',
          note: 'Dealer bandwidth payments count in the period when WANCOM verifies them.',
          headings: ['Source', 'Collected'],
          rows: [
            ['Subscriber collections', reportMoney(subscriberPaisa)],
            ['Dealer bandwidth collections', reportMoney(wholesale.totalPaisa)],
            ['Total collected', reportMoney(subscriberPaisa + wholesale.totalPaisa)],
          ],
        },
        {
          title: 'Dealer bandwidth collections',
          note: 'Verified payments against wholesale bandwidth bills for dealers in this city.',
          headings: ['Dealer', 'Verified payments', 'Collected'],
          rows: wholesale.dealers.map((row) => [row.name, row.count, reportMoney(row.paisa)]),
        },
      ] : []),
      {
        title: 'Invoice details',
        note: 'Invoices are selected by issue date. Payment status and balance are current.',
        headings: ['Invoice', 'Customer', 'Branch', 'Issued', 'Due', 'Billed', 'Paid', 'Balance', 'Status'],
        rows: billing.invoices.map((row) => [
          row.invoiceNumber, row.customerName || '—', branchName(row.branchId),
          dates.format(new Date(row.issuedAt)), dates.format(new Date(row.dueAt)),
          reportMoney(row.billedPaisa), reportMoney(row.paidPaisa), reportMoney(row.balancePaisa), row.status,
        ]),
      },
      {
        title: 'Overdue aging by branch',
        note: 'Current unpaid balances across all billing months.',
        headings: ['Branch', 'Days overdue', 'Invoices', 'Balance'],
        rows: [...billing.aging].sort((a, b) => branchName(a.branchId).localeCompare(branchName(b.branchId)) || a.bucket.localeCompare(b.bucket))
          .map((row) => [branchName(row.branchId), row.bucket, row.count, reportMoney(row.paisa)]),
      },
      {
        title: 'Customer growth by branch',
        note: 'New customer records and distinct customers with recorded activation or suspension status changes.',
        headings: ['Branch', 'New customers', 'Activated', 'Suspended'],
        rows: [...growthBranches].map((id) => {
          const row = growthByBranch.get(id);
          return [branchName(id), row?.newCustomers ?? 0, row?.activated ?? 0, row?.suspended ?? 0];
        }),
      },
      {
        title: 'Payment methods',
        note: 'Confirmed payments received during the selected period.',
        headings: ['Method', 'Payments', 'Collected'],
        rows: [...billing.payments].sort((a, b) => b.paisa - a.paisa).map((row) => [methods[row.method] ?? row.method, row.count, reportMoney(row.paisa)]),
      },
    ],
  };
}
