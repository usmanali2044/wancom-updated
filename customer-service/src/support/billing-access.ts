// Outstanding money alone does not establish why a connection is offline.
export function verifiedPaymentHold(customer: { status: string } | null, detail: unknown, summary: any): boolean {
  if (!customer || !['suspended', 'expired'].includes(customer.status)) return false;
  if (!detail || typeof detail !== 'object') return false;
  const change = detail as Record<string, unknown>;
  if (change.source !== 'billing-service' || change.to !== customer.status) return false;
  return Array.isArray(summary?.supportSuspensions) && summary.supportSuspensions.some((invoice: any) =>
    typeof invoice?.invoiceNumber === 'string' && invoice.invoiceNumber.length > 0
    && [`Payment overdue for invoice ${invoice.invoiceNumber}`, `Grace period exceeded for invoice ${invoice.invoiceNumber}`].includes(String(change.reason)));
}

export const paymentHoldMessage = (romanUrdu: boolean) => romanUrdu
  ? 'Billing record ke mutabiq overdue bill ki wajah se aapki service band hai. Pehle Bills & payments mein outstanding bill pay karein. Payment kar chuke hain ya charge par aitraaz hai to branch manager se review karwayein. Service active hone ke baad bhi internet ka masla rahe to yahan batayein.'
  : 'Your billing record confirms that service is suspended for an unpaid overdue bill. Please pay the outstanding bill in Bills & payments first. If you already paid or dispute the charge, ask your branch manager to review it. If the internet problem continues after service becomes active, tell us here.';
