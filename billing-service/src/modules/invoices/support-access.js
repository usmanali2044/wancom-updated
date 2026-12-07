// Only current unpaid invoices whose billing suspension was actually applied.
// Customer Service must also verify the customer's current status and history.
export function supportSuspensions(invoices, now = new Date()) {
  return invoices.filter((invoice) => {
    const due = new Date(invoice.dueAt).getTime();
    return ['issued', 'partial', 'overdue'].includes(invoice.status)
      && Number(invoice.balanceDue) > 0 && invoice.radiusSuspended === true
      && !invoice.onboardingCustomerId && Number.isFinite(due)
      && now.getTime() >= due;
  }).map((invoice) => ({ invoiceNumber: invoice.invoiceNumber }));
}
