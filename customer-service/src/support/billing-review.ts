import type { SupportAdvance, SupportInvoice, SupportPayment } from '../billing/support-billing';
import { billingReviewIntent, normalizeBillingTerms } from './triage-policy';

export type BillingFlow = 'addon' | 'refund' | 'pay' | 'balance' | 'statement' | 'advance';

export function billingFlow(text: string): BillingFlow | undefined {
  text = normalizeBillingTerms(text);
  if (/\badd[\s-]*ons?\b/i.test(text) && /\b(?:not|never|didn['’]?t|don['’]?t|nahi|nahin|nai|nhi|without|wrong|extra|dispute|charged)\b/i.test(text)) return 'addon';
  if (billingReviewIntent(text) === 'refund') return 'refund';
  if (/\b(?:advance payment|advance (?:mein |me )?(?:pay|paid)|paid? in advance|prepaid|available (?:account )?credit|credit balance)\b/i.test(text)) return 'advance';
  if (/\b(?:pay (?:my |the )?bill|bill pay|unpaid bill|bill (?:is )?unpaid|bill.{0,18}(?:paid nahi|pay nahi|nahi pay))\b/i.test(text)) return 'pay';
  if (/\b(?:balance.{0,25}(?:kitna|baqi)|(?:kitna|baqi).{0,25}balance|how much.{0,35}(?:owe|outstanding|bill)|(?:exact|current|outstanding).{0,30}(?:bill amount|balance|due amount|amount outstanding|amount (?:do )?i owe)|amount i owe|(?:bill|balance|due|raqam).{0,25}(?:kitna|kitne|amount)|(?:kitna|kitne).{0,25}(?:bill|balance|due|dena|baqi|baki))\b/i.test(text)) return 'balance';
  if (billingReviewIntent(text) === 'dispute' || /\bbreakdown\b|tafsil|tafseel/i.test(text) || /\b(?:bill|invoice).{0,40}\b(?:paid|unpaid|settled)\b|\b(?:paid|unpaid).{0,25}\b(?:bill|invoice)\b/i.test(text) || /\b(?:dikha\w*|show)\b.{0,30}\b(?:bill|breakdown|charges?)\b|\b(?:bill|breakdown|charges?)\b.{0,30}\b(?:dikha\w*|show)\b/i.test(text)) return 'statement';
}

const money = new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 2 });

const paymentStatus = (status: string, romanUrdu: boolean) => {
  const labels: Record<string, [string, string]> = {
    paid: ['is paid', 'paid hai'],
    partial: ['is partially paid', 'partially paid hai'],
    issued: ['is unpaid', 'unpaid hai'],
    overdue: ['is overdue', 'overdue hai'],
  };
  const label = labels[status];
  return label ? label[romanUrdu ? 1 : 0] : (romanUrdu ? `ka status ${status} hai` : `status is ${status}`);
};

export function invoiceStatement(invoice: {
  status: string; totalPkr: number; paidPkr: number; balancePkr: number; moreItems?: boolean;
  items?: { kind?: string; label?: string; amountPkr: number }[];
}, romanUrdu: boolean) {
  const lines = (invoice.items || []).map((item) => `${item.label || item.kind || 'Charge'}: ${money.format(item.amountPkr)}`).join('; ');
  const head = romanUrdu
    ? `Aapka bill ${paymentStatus(invoice.status, true)}. Total ${money.format(invoice.totalPkr)}, paid ${money.format(invoice.paidPkr)}, balance ${money.format(invoice.balancePkr)}.`
    : `Your bill ${paymentStatus(invoice.status, false)}. Total ${money.format(invoice.totalPkr)}, paid ${money.format(invoice.paidPkr)}, balance ${money.format(invoice.balancePkr)}.`;
  const detail = lines ? ` Charges: ${lines}.` : '';
  const more = invoice.moreItems ? (romanUrdu ? ' Baqi lines Bills & payments mein hain.' : ' Remaining lines are in Bills & payments.') : '';
  const review = romanUrdu
    ? ' Recorded charge is baat ka saboot nahi ke aapne woh authorize kiya. Agar koi line ghalat lagti hai to apni branch visit karein ya WANCOM support (support@wancom.online) se review karwayein.'
    : ' A recorded charge is not proof that you authorized it. If a line looks wrong, visit your branch or contact WANCOM support at support@wancom.online.';
  return head + detail + more + review;
}

export function verifiedBillingReply(input: {
  flow: BillingFlow;
  romanUrdu: boolean;
  invoice: SupportInvoice | null;
  lastPayment: SupportPayment | null;
  billingVerified: boolean;
  balancePkr?: number;
  advance?: SupportAdvance;
  packageUsed: boolean;
  registeredAddons: string[] | null;
}): { action?: 'pay_bill'; reply: string } {
  const { flow, romanUrdu: ru, invoice, lastPayment, billingVerified, balancePkr, packageUsed, registeredAddons } = input;
  const contact = ru ? 'Apni branch visit karein ya WANCOM support (support@wancom.online) se rabta karein.'
    : 'Visit your branch or contact WANCOM support at support@wancom.online.';
  const unpaid = billingVerified && (balancePkr ?? 0) > 0;
  if (flow === 'advance') {
    const advance = input.advance;
    if (!billingVerified || !advance) return { reply: ru
      ? 'Is waqt advance payment aur credit verify nahi ho saka. Bills & payments dekhein.'
      : 'I could not verify advance payments or account credit. Check Bills & payments.' };
    const credit = money.format(advance.availableCreditPkr);
    const paid = advance.latestAdvancePkr === null ? null : money.format(advance.latestAdvancePkr);
    const payment = paid ? (ru ? `Latest confirmed advance credit ${paid} hai.` : `Your latest confirmed advance credit was ${paid}.`)
      : (ru ? 'Koi confirmed advance payment record mein nahi mili.' : 'I found no confirmed advance payment in your billing records.');
    return { reply: payment + (ru ? ` Abhi available credit ${credit} hai.` : ` Your available credit is ${credit}.`) };
  }
  if (flow === 'statement') {
    if (!billingVerified || !invoice) return { reply: ru
      ? 'Main is waqt bill ka paid status verify nahi kar saka. Bills & payments mein apni invoice dekhein.'
      : 'I could not verify whether your bill is paid. Open Bills & payments to see the invoice.' };
    return { action: invoice.balancePkr > 0 ? 'pay_bill' as const : undefined, reply: invoiceStatement(invoice, ru) };
  }
  if (flow === 'addon') {
    if (!registeredAddons) return { reply: ru ? 'Main add-on record verify nahi kar saka. ' + contact : 'I could not verify your add-on records. ' + contact };
    if (!registeredAddons.length) return { reply: ru ? 'Aapke account mein koi active add-on record nahi mila. Agar invoice par add-on charge hai, ' + contact
      : 'No active add-on was found on your account. If your invoice shows an add-on charge, ' + contact };
    const names = registeredAddons.join(', ');
    return { reply: ru ? `Aapke account mein ye add-ons active dikh rahe hain: ${names}. Agar disputed add-on is list mein nahi hai ya aapne authorize nahi kiya, ${contact}`
      : `Your account shows these active add-ons: ${names}. If the disputed add-on is missing or you did not authorize it, ${contact}` };
  }
  if (flow === 'refund' && billingVerified && lastPayment) {
    const amount = money.format(lastPayment.amountPkr);
    if (lastPayment.status === 'refunded') return { reply: ru
      ? `Aapki last payment (${amount}) billing record mein refunded hai. ${contact}`
      : `Your last payment (${amount}) is recorded as refunded. ${contact}` };
    if (packageUsed) return { reply: ru
      ? `Aapki ${amount} payment process ho chuki hai aur paid package ki usage record mein hai. WANCOM policy ke mutabiq use kiye gaye package ki payment refundable nahi hai. ${contact}`
      : `Your ${amount} payment was processed and the paid package has recorded usage. Under WANCOM policy, a used package is ineligible for a refund. ${contact}` };
    return { reply: ru
      ? `Aapki ${amount} payment process ho chuki hai. Refund eligibility review ke liye ${contact}`
      : `Your ${amount} payment was processed. For a refund eligibility review, ${contact}` };
  }
  const action = unpaid && (flow !== 'refund' || (invoice?.paidPkr === 0 && invoice.balancePkr > 0)) ? 'pay_bill' as const : undefined;
  if (action) return { action, reply: ru
    ? `Aapka outstanding balance ${money.format(balancePkr!)} hai. Payment ke liye Pay Bill kholein.`
    : `Your outstanding balance is ${money.format(balancePkr!)}. Open Pay Bill to make a payment.` };
  if (flow === 'refund') return { reply: ru
    ? 'Refund ke liye koi payment verify nahi ho saki. ' + contact
    : 'I could not verify a payment for refund review. ' + contact };
  if (billingVerified && balancePkr === 0) return { reply: ru ? 'Aapka koi outstanding balance nahi hai.' : 'You have no outstanding balance.' };
  return { reply: ru ? 'Main balance verify nahi kar saka. Bills & payments mein apni invoices dekhein.'
    : 'I could not verify the balance. Check your invoices in Bills & payments.' };
}
