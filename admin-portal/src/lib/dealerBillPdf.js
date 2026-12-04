import { jsPDF } from 'jspdf';

const pkr = new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', currencyDisplay: 'code' });
const amount = (value) => pkr.format(value).replace(/\s/g, ' ');

export function dealerBillPdf({ dealer, bill, payments }) {
  const pdf = new jsPDF({ format: 'a4', unit: 'mm' });
  const billNumber = `WB-${bill.id}`;
  pdf.setProperties({ title: `WANCOM ${billNumber} - ${dealer.businessName} - ${bill.month}` });
  pdf.setFillColor('#14695c');
  pdf.rect(0, 0, 210, 38, 'F');
  pdf.setTextColor('#ffffff');
  pdf.setFontSize(13);
  pdf.text('WANCOM', 17, 14);
  pdf.setFontSize(21);
  pdf.text('Dealer bandwidth bill', 17, 27);
  pdf.setTextColor('#172b39');
  pdf.setFontSize(12);
  pdf.text(pdf.splitTextToSize(dealer.businessName, 175), 17, 52);
  pdf.setFontSize(10);
  pdf.text(`Dealer ${dealer.code}  |  Bill ${billNumber}`, 17, 65);
  pdf.text(`Billing month ${bill.month}  |  Due ${new Date(bill.dueDate).toISOString().slice(0, 10)}`, 17, 71);
  const lines = [
    ['Committed capacity', `${bill.mbps} Mbps`],
    ['Monthly rate per Mbps', amount(bill.unitRate)],
    ['Billed amount', amount(bill.amount)],
    ['Verified payments', amount(bill.paidAmount)],
    ['Outstanding balance', amount(Number(bill.amount) - Number(bill.paidAmount))],
  ];
  lines.forEach(([name, value], index) => {
    const y = 85 + index * 11;
    if (index % 2 === 0) {
      pdf.setFillColor('#edf5f3');
      pdf.rect(17, y - 6, 176, 10, 'F');
    }
    pdf.setFont('helvetica', index === lines.length - 1 ? 'bold' : 'normal');
    pdf.text(name, 20, y);
    pdf.text(value, 190, y, { align: 'right' });
  });
  pdf.setFont('helvetica', 'normal');
  pdf.text('Pending payments are applied after verification by WANCOM.', 17, 143);
  function ledgerHeader(y) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.text(`Payments for ${billNumber}`, 17, y);
    pdf.setFillColor('#edf5f3');
    pdf.rect(17, y + 3, 176, 9, 'F');
    pdf.setFontSize(9);
    pdf.text('Reference', 20, y + 9);
    pdf.text('Date', 109, y + 9);
    pdf.text('Amount', 155, y + 9, { align: 'right' });
    pdf.text('Status', 162, y + 9);
    pdf.setFont('helvetica', 'normal');
    return y + 18;
  }
  let y = ledgerHeader(155);
  if (!payments.length) pdf.text('No payments submitted for this bill.', 20, y);
  for (const payment of payments) {
    const references = pdf.splitTextToSize(payment.transactionRef || payment.paymentRef, 83);
    const height = Math.max(8, references.length * 4 + 3);
    if (y + height > 280) {
      pdf.addPage();
      y = ledgerHeader(20);
    }
    pdf.text(references, 20, y);
    pdf.text(new Date(payment.paymentDate).toISOString().slice(0, 10), 109, y);
    pdf.text(amount(payment.amount), 155, y, { align: 'right' });
    pdf.text(payment.verificationStatus, 162, y);
    y += height;
  }
  return pdf;
}
