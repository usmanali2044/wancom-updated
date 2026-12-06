import { ConflictException } from '@nestjs/common';
import { jsPDF } from 'jspdf';

const money = (value: unknown) => 'PKR ' + Number(value ?? 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (value?: string) => value ? new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeZone: 'Asia/Karachi' }).format(new Date(value)) : '—';

export function billingDocument(kind: 'invoice' | 'receipt', record: any) {
  if (kind === 'receipt' && record.status !== 'succeeded') throw new ConflictException('A receipt is available once payment is confirmed');
  const receipt = kind === 'receipt';
  const reference = String(receipt ? record.paymentNumber : record.invoiceNumber);
  const title = receipt ? 'Payment receipt' : 'Internet service invoice';
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const heading = () => {
    pdf.setFillColor(17, 78, 65);
    pdf.rect(0, 0, 210, 42, 'F');
    pdf.setTextColor(255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(22);
    pdf.text('WANCOM', 17, 18);
    pdf.setFontSize(12);
    pdf.text(title + '  |  ' + reference, 17, 31);
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(25, 47, 41);
    pdf.setFontSize(10);
  };
  heading();
  let y = 53;
  const line = (label: string, value: string) => {
    const lines = pdf.splitTextToSize(label, 110) as string[];
    const height = Math.max(9, lines.length * 5 + 3);
    if (y + height > 278) {
      pdf.addPage();
      heading();
      y = 53;
    }
    pdf.text(lines, 17, y);
    pdf.text(value, 193, y, { align: 'right', maxWidth: 60 });
    y += height;
  };
  if (receipt) {
    const test = String(record.method).includes('sandbox') || String(record.method).includes('demo') || record.method === 'stripe_test';
    if (test) line('TEST MODE — Simulated payment', '');
    line('Payment received', date(record.receivedAt || record.updatedAt));
    line('Invoice', record.invoice?.invoiceNumber || 'Advance / account payment');
    line('Reference', record.providerReference || reference);
    line('Method', String(record.method ?? '').replaceAll('_', ' '));
    line('Amount received', money(record.amount));
  } else {
    line('Customer', record.customerName || 'Account #' + record.customerId);
    line('Billing period', record.billingMonth || date(record.billingPeriodStart));
    line('Issued', date(record.issuedAt));
    line('Due', date(record.dueAt));
    line('Status', String(record.status).replaceAll('_', ' '));
    for (const item of record.items ?? []) line(String(item.description), money(item.lineTotal));
    line('Invoice total', money(record.total));
    line('Paid', money(record.paidAmount));
    line('Credit applied', money(record.creditApplied));
    line('Balance due', money(record.balanceDue));
  }
  return { filename: 'WANCOM-' + kind + '-' + reference.replace(/[^a-z0-9-]/gi, '-') + '.pdf',
    base64: Buffer.from(pdf.output('arraybuffer')).toString('base64') };
}
