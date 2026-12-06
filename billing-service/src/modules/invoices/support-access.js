// Only current unpaid invoices whose billing suspension was actually applied.
// Customer Service must also verify the customer's current status and history.
export function supportSuspensions(invoices, now = new Date()) {
  return invoices.filter((invoice) => {
    const due = new Date(invoice.dueAt).getTime();
    const grace = Number(invoice.graceDays ?? 3);
    return ['issued', 'partial', 'overdue'].includes(invoice.status)
      && Number(invoice.balanceDue) > 0 && invoice.radiusSuspended === true
      && !invoice.onboardingCustomerId && Number.isFinite(due)
      && Number.isFinite(grace) && grace >= 0
      && now.getTime() >= due + grace * 86400000;
  }).map((invoice) => ({ invoiceNumber: invoice.invoiceNumber }));
}
