import { jsPDF } from 'jspdf';
import { reportMoney } from './cityPerformance.js';

export function cityPerformancePdf(report, logo, statement) {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const area = report.branchName ? `${report.branchName} (${report.city})` : report.city;
  pdf.setProperties({ title: `WANCOM - ${area} performance report`, author: 'WANCOM' });
  const money = (paisa) => reportMoney(paisa).replace(/\s/g, ' ');
  const ink = '#172b39';
  const muted = '#52656d';
  const teal = '#14695c';
  const left = 16;
  const right = 194;

  function label(text, x, y, { size = 9, bold = false, color = ink, align = 'left' } = {}) {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    pdf.setTextColor(color);
    pdf.text(String(text), x, y, { align });
  }

  function header(title = report.branchName ? 'Monthly branch statement' : 'Monthly city statement') {
    pdf.setFillColor(teal);
    pdf.rect(0, 0, 210, 42, 'F');
    pdf.setFillColor('#ffffff');
    pdf.roundedRect(149, 10, 45, 20, 2, 2, 'F');
    pdf.addImage(logo, 'PNG', 151, 13, 41, 14, 'wancom-logo');
    label(title, left, 24, { color: '#ffffff', bold: true, size: 21 });
    label(`${area}  |  As of ${report.asOf}`, left, 34, { color: '#ffffff' });
  }

  header();
  const metrics = [
    ['Total subscribers', report.subscribers],
    ['Month-to-date collections', money(report.monthPaisa)],
    ['All-time collections', money(report.salesPaisa)],
    ['Outstanding balance', money(report.outstandingPaisa)],
  ];
  metrics.forEach(([name, value], index) => {
    const x = left + index * 45;
    pdf.setFillColor('#edf5f3');
    pdf.roundedRect(x, 48, 43, 21, 2, 2, 'F');
    label(name, x + 3, 55, { size: 7.5, color: muted });
    label(value, x + 3, 64, { size: 10, bold: true });
  });
  label(`Subscriber status: ${report.active} active / ${report.expired} expired / ${report.suspended} suspended`, left, 78);
  label(`Invoices: ${report.paidInvoices} paid / ${report.openInvoices} open`, left, 84);

  label('Collections over the last six months', left, 98, { size: 13, bold: true });
  label('Confirmed branch payments by month. Latest month is month-to-date.', left, 105, { size: 8, color: muted });
  const peak = Math.max(1, ...report.monthly.map(({ paisa }) => paisa));
  const chartBottom = 160;
  pdf.setDrawColor('#d7e3e0');
  for (let index = 0; index <= 4; index++) pdf.line(left, chartBottom - index * 10, right, chartBottom - index * 10);
  const slot = (right - left) / Math.max(1, report.monthly.length);
  report.monthly.forEach(({ label: month, paisa }, index) => {
    const x = left + slot * (index + 0.5);
    const height = paisa / peak * 40;
    pdf.setFillColor(index === report.monthly.length - 1 ? teal : '#527cb0');
    if (height) pdf.rect(x - 7, chartBottom - height, 14, height, 'F');
    label(money(paisa), x, chartBottom - height - 2.5, { align: 'center', size: 7.5, bold: true });
    label(month, x, chartBottom + 6, { align: 'center', size: 8, color: muted });
  });

  label('Billing and collections statement', left, 180, { size: 13, bold: true });
  pdf.setFillColor('#edf5f3');
  pdf.rect(left, 184, right - left, 9, 'F');
  label('Billing month', left + 2, 190, { bold: true });
  label('Invoices issued', 108, 190, { bold: true, align: 'right' });
  label('Amount billed', 147, 190, { bold: true, align: 'right' });
  label('Collections received', right - 2, 190, { bold: true, align: 'right' });
  report.monthly.forEach((row, index) => {
    const y = 199 + index * 8;
    const latest = index === report.monthly.length - 1;
    if (latest) {
      pdf.setFillColor('#edf5f3');
      pdf.rect(left, y - 5, right - left, 8, 'F');
    }
    label(row.label + (latest ? ' (month to date)' : ''), left + 2, y, { bold: latest });
    label(row.invoices, 108, y, { align: 'right', bold: latest });
    label(money(row.billedPaisa), 147, y, { align: 'right', bold: latest });
    label(money(row.paisa), right - 2, y, { align: 'right', bold: latest });
    pdf.setDrawColor('#d7e3e0');
    pdf.line(left, y + 3, right, y + 3);
  });
  label('Invoices use issue date. Collections use payment date and may include earlier bills.', left, 255, { size: 8, color: muted });

  function branchTable(y) {
    label('Branch collections and subscribers', left, y, { size: 13, bold: true });
    pdf.setFillColor('#edf5f3');
    pdf.rect(left, y + 4, right - left, 9, 'F');
    label('Branch', left + 2, y + 10, { bold: true });
    label('Subscribers', 112, y + 10, { bold: true, align: 'right' });
    label('Month to date', 150, y + 10, { bold: true, align: 'right' });
    label('All-time sales', right - 2, y + 10, { bold: true, align: 'right' });
    return y + 20;
  }

  pdf.addPage();
  header('Branch breakdown');
  let y = branchTable(52);
  if (!report.branches.length) label('No branches are assigned to this city.', left + 2, y);
  for (const branch of report.branches) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    const lines = pdf.splitTextToSize(branch.name, 65);
    const height = Math.max(9, lines.length * 4 + 4);
    if (y + height > 267) {
      pdf.addPage();
      header('Branch breakdown');
      y = branchTable(52);
    }
    label(lines[0], left + 2, y);
    lines.slice(1).forEach((line, index) => label(line, left + 2, y + (index + 1) * 4));
    label(branch.subscribers, 112, y, { align: 'right' });
    label(money(branch.monthPaisa), 150, y, { align: 'right' });
    label(money(branch.salesPaisa), right - 2, y, { align: 'right' });
    pdf.setDrawColor('#d7e3e0');
    pdf.line(left, y + height - 5, right, y + height - 5);
    y += height;
  }

  if (statement) {
    const detailHeader = () => header('Selected month detail');
    pdf.addPage();
    detailHeader();
    label(statement.title, left, 52, { size: 14, bold: true });
    label('Subscriber billing vs collections', left, 60, { size: 10, bold: true });
    const maximum = Math.max(1, ...statement.comparison.flatMap(({ billed, collected }) => [billed, collected]));
    statement.comparison.forEach((row, index) => {
      const top = 68 + index * 20;
      label(row.label, left, top, { bold: true });
      [[row.billed, 'Billed', '#527cb0'], [row.collected, 'Collected', teal]].forEach(([amount, name, color], bar) => {
        const line = top + 6 + bar * 6;
        label(name, left, line, { size: 8 });
        pdf.setFillColor(color);
        if (amount) pdf.rect(40, line - 3, 106 * amount / maximum, 3, 'F');
        label(money(amount), right, line, { align: 'right', size: 8, bold: true });
      });
    });
    y = 110;
    for (const table of statement.tables) {
      const widths = table.headings.length === 9 ? [27, 24, 18, 19, 19, 19, 19, 19, 14]
        : Array(table.headings.length).fill((right - left) / table.headings.length);
      const drawTableHeading = () => {
        label(table.title, left, y, { size: 12, bold: true });
        label(table.note, left, y + 6, { size: 8, color: muted });
        pdf.setFillColor('#edf5f3');
        pdf.rect(left, y + 9, right - left, 8, 'F');
        let x = left;
        table.headings.forEach((heading, index) => {
          label(heading, x + 2, y + 14, { size: 7.5, bold: true });
          x += widths[index];
        });
        y += 22;
      };
      const nextPage = () => {
        pdf.addPage();
        detailHeader();
        y = 52;
      };
      if (y + 29 > 266) nextPage();
      drawTableHeading();
      if (!table.rows.length) {
        label('No records for this section.', left + 2, y, { color: muted });
        y += 8;
      }
      for (const row of table.rows) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.4);
        const cells = row.map((value, index) => pdf.splitTextToSize(String(value).replace(/\s/g, ' '), widths[index] - 4));
        const height = Math.max(7, ...cells.map((lines) => lines.length * 3.5 + 3));
        if (y + height > 269) {
          nextPage();
          drawTableHeading();
        }
        let x = left;
        cells.forEach((lines, index) => {
          lines.forEach((line, lineIndex) => label(line, x + 2, y + lineIndex * 3.5, { size: 7.4 }));
          x += widths[index];
        });
        pdf.setDrawColor('#d7e3e0');
        pdf.line(left, y + height - 4, right, y + height - 4);
        y += height;
      }
      y += 8;
    }
  }

  const pageCount = pdf.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    pdf.setPage(page);
    label(report.includesTestPayments ? 'Collections may include confirmed test payments.' : 'Collections reflect confirmed payments.', left, 278, { size: 8, color: muted });
    label('Sales are attributed to their assigned branch. Applied credit is excluded.', left, 284, { size: 7.5, color: muted });
    label(`${page} / ${pageCount}`, right, 284, { size: 8, align: 'right', color: muted });
  }
  return pdf;
}
