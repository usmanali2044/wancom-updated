export type SupportInvoice = {
  invoiceNumber: string;
  billingMonth: string | null;
  dueAt: string;
  status: string;
  totalPkr: number;
  paidPkr: number;
  balancePkr: number;
  items: { kind: string; label: string; amountPkr: number }[];
  moreItems: boolean;
  recentPayments: { amountPkr: number; receivedAt: string | null }[];
};

export type SupportPayment = {
  status: 'succeeded' | 'refunded';
  amountPkr: number;
  receivedAt: string | null;
  invoice: {
    invoiceNumber: string;
    status: string;
    paidAt: string | null;
    periodStart: string;
    periodEnd: string;
    includesPackage: boolean;
  } | null;
};

export type SupportAdvance = {
  availableCreditPkr: number;
  latestAdvancePkr: number | null;
};
